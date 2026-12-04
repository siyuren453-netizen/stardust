import { WorkspaceList } from "../components/shell/WorkspaceList";
import { useUiText } from "../i18n/useUiText";
import { cn } from "../lib/utils";
import {
  LONG_TEXT_EXPAND_THRESHOLD,
  renderFileTypeIcon,
  DROPBOX_ITEMS_LOAD_STEP,
} from "./fileTransferPagePresentation";
import { Textarea } from "../components/ui/textarea";
import { Spinner } from "../components/ui/spinner";
import {
  SendIcon,
  CheckIcon,
  CopyIcon,
  FolderOpenIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react";
import { DropboxUploadQueueSection } from "./FileTransferActivity";
import { Button } from "../components/ui/button";
import {
  formatFileTransferRemainingExpiry,
  formatFileTransferTime,
  formatFileTransferSourceLabel,
  formatFileTransferBytes,
} from "./fileTransferClient";
import { FileTransferImageThumb } from "./FileTransferPreviews";
import { isElectron } from "../env";
import { IncrementalLoadFooter } from "./FileTransferRows";
import type { FileTransferHostViewProps } from "./FileTransferHostView";

export function FileTransferDropboxPane({
  dropboxScrollRef,
  handleZoneDragEnter,
  handleZoneDragOver,
  handleZoneDragLeave,
  handleZoneDrop,
  dropboxPaneVisible,
  t,
  locale,
  fileInputId,
  fileInputRef,
  enqueueFiles,
  draggingZone,
  maxLimitLabel,
  textInputRef,
  textDraft,
  setTextDraft,
  handleTextKeyDown,
  sendingText,
  handleSendText,
  effectiveEnvironmentId,
  loadError,
  fetchItems,
  items,
  retentionDays,
  clearingScope,
  handleClearScope,
  setClearAllDialogOpen,
  loading,
  visibleDropboxItems,
  loadedTextById,
  loadingTextIds,
  expandedTextIds,
  nowMs,
  busyItemIds,
  copiedId,
  setImagePreview,
  toggleExpandText,
  handleInsertItemIntoComposer,
  handleCopyTextItem,
  handleDownloadItem,
  handleRevealItem,
  handleDeleteItem,
  handleLoadMoreDropboxItems,
  handleShowAllDropboxItems,
}: Pick<
  FileTransferHostViewProps,
  | "dropboxScrollRef"
  | "handleZoneDragEnter"
  | "handleZoneDragOver"
  | "handleZoneDragLeave"
  | "handleZoneDrop"
  | "dropboxPaneVisible"
  | "t"
  | "locale"
  | "fileInputId"
  | "fileInputRef"
  | "enqueueFiles"
  | "draggingZone"
  | "maxLimitLabel"
  | "textInputRef"
  | "textDraft"
  | "setTextDraft"
  | "handleTextKeyDown"
  | "sendingText"
  | "handleSendText"
  | "effectiveEnvironmentId"
  | "loadError"
  | "fetchItems"
  | "items"
  | "retentionDays"
  | "clearingScope"
  | "handleClearScope"
  | "setClearAllDialogOpen"
  | "loading"
  | "visibleDropboxItems"
  | "loadedTextById"
  | "loadingTextIds"
  | "expandedTextIds"
  | "nowMs"
  | "busyItemIds"
  | "copiedId"
  | "setImagePreview"
  | "toggleExpandText"
  | "handleInsertItemIntoComposer"
  | "handleCopyTextItem"
  | "handleDownloadItem"
  | "handleRevealItem"
  | "handleDeleteItem"
  | "handleLoadMoreDropboxItems"
  | "handleShowAllDropboxItems"
>) {
  const text = useUiText();
  return (
    <section
      ref={dropboxScrollRef}
      onDragEnter={handleZoneDragEnter("dropbox")}
      onDragOver={handleZoneDragOver}
      onDragLeave={handleZoneDragLeave("dropbox")}
      onDrop={handleZoneDrop("dropbox")}
      className={cn(
        "relative min-h-0 min-w-0 overflow-y-auto px-5.5 py-4",
        !dropboxPaneVisible && "hidden",
      )}
    >
      <div className="flex flex-col gap-3.5 pb-6">
        <input
          id={fileInputId}
          ref={fileInputRef}
          type="file"
          multiple
          aria-label={t("Choose files aria")}
          className="sr-only"
          onChange={(event) => {
            const selected = Array.from(event.target.files ?? []);
            if (selected.length > 0) {
              enqueueFiles(selected);
            }
            event.target.value = "";
          }}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className={cn(
            "flex w-full cursor-pointer items-center gap-3 rounded-rail-item border border-dashed border-input px-4 py-3 text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            draggingZone === "dropbox"
              ? "bg-(--glimmer-lamp-ring) ring-1 ring-(--glimmer-lamp)"
              : "bg-(--glimmer-seg) hover:bg-(--glimmer-seg-on)",
          )}
        >
          <UploadIcon aria-hidden className="size-5 shrink-0 text-muted-foreground" />
          <span className="text-stardust-body text-muted-foreground">
            <strong className="font-medium text-foreground">{t("Upload title")}</strong> ?{" "}
            {t("Upload subtitle", { limit: maxLimitLabel })}
          </span>
        </button>

        {/* Quick text snippet composer */}
        <details open={textDraft.length > 0} className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">{text("Write a text snippet")}</summary>
          <div className="mt-2 flex items-end gap-2">
            <Textarea
              ref={textInputRef}
              rows={2}
              value={textDraft}
              aria-label={t("Text input aria")}
              placeholder={t("Text placeholder")}
              onChange={(event) => setTextDraft(event.target.value)}
              onKeyDown={handleTextKeyDown}
            />
            <div className="flex items-center justify-between gap-2">
              <span className="hidden text-xs text-muted-foreground @min-[900px]/transfer:inline">
                {t("Shortcut hint")}
              </span>
              <button
                type="button"
                aria-label={t(sendingText ? "Sending text" : "Send text")}
                disabled={sendingText || textDraft.trim().length === 0}
                onClick={() => void handleSendText()}
                className={cn(
                  "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors duration-120 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default disabled:opacity-45",
                  textDraft.trim().length > 0
                    ? "bg-(--glimmer-inv) text-(--glimmer-inv-ink)"
                    : "bg-(--glimmer-seg) text-muted-foreground",
                )}
              >
                {sendingText ? <Spinner size="xs" /> : <SendIcon aria-hidden className="size-3" />}
                <span className="hidden @min-[900px]/transfer:inline">
                  {sendingText ? t("Sending text") : t("Send text")}
                </span>
              </button>
            </div>
          </div>
        </details>

        {/* Isolated dropbox upload queue */}
        <DropboxUploadQueueSection environmentId={effectiveEnvironmentId} />

        {loadError ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-(--glimmer-line) pb-2.5 text-xs text-(--glimmer-bad)">
            <span className="min-w-0 flex-1 break-words">{loadError}</span>
            <Button size="xs" variant="ghost-muted" onClick={() => void fetchItems("manual")}>
              {t("Retry")}
            </Button>
          </div>
        ) : null}

        {/* Hairline records list */}
        <div className="mt-1">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 text-xs text-muted-foreground">
            <span className="glimmer-num">
              {t("List summary", { count: items.length, days: retentionDays })}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={clearingScope !== null}
                aria-label={t("Clear expired")}
                onClick={() => void handleClearScope("expired")}
                className="cursor-pointer text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-45"
              >
                {t("Clear expired")}
              </button>
              {items.length > 0 ? (
                <button
                  type="button"
                  disabled={clearingScope !== null}
                  aria-label={t("Clear all")}
                  onClick={() => setClearAllDialogOpen(true)}
                  className="cursor-pointer text-xs text-(--glimmer-bad) transition-colors hover:underline disabled:opacity-45"
                >
                  {t("Clear all")}
                </button>
              ) : null}
            </div>
          </div>

          {loading ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-muted-foreground">
              <Spinner size="md" tone="muted" />
              <p className="text-xs">{t("Loading items")}</p>
            </div>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-1.5 py-12 text-center">
              <p className="text-sm font-medium text-foreground">{t("Empty title")}</p>
              <p className="max-w-xs text-xs text-muted-foreground">{t("Empty hint")}</p>
            </div>
          ) : (
            <div>
              {(["file", "text"] as const).map((kind) => {
                const group = visibleDropboxItems.filter((item) =>
                  kind === "text" ? item.kind === "text" : item.kind !== "text",
                );
                if (group.length === 0) return null;
                return (
                  <div key={kind} className="mb-3.5">
                    <WorkspaceList
                      title={kind === "text" ? text("Text snippets") : text("Installers and files")}
                      count={
                        items.filter((item) =>
                          kind === "text" ? item.kind === "text" : item.kind !== "text",
                        ).length
                      }
                    >
                      {group.map((item) => {
                        const isText = item.kind === "text";
                        const resolvedFullText = isText
                          ? (item.textContent ?? loadedTextById[item.id])
                          : undefined;
                        const displayText = isText
                          ? (resolvedFullText ?? item.textPreview ?? item.name)
                          : "";
                        const needsFullTextFetch =
                          isText && resolvedFullText === undefined && item.hasFullText === true;
                        const isLoadingText = loadingTextIds.has(item.id);
                        const canExpand =
                          isText &&
                          (needsFullTextFetch ||
                            displayText.length > LONG_TEXT_EXPAND_THRESHOLD ||
                            displayText.split("\n").length > 4);
                        const isExpanded = expandedTextIds.has(item.id);
                        const expiry = formatFileTransferRemainingExpiry(
                          item.expiresAt,
                          nowMs,
                          locale,
                        );
                        const createdLabel = formatFileTransferTime(item.createdAt, nowMs, locale);
                        const sourceLabel = formatFileTransferSourceLabel(
                          item.sourceClient,
                          item.sourceLabel,
                          locale,
                        );
                        const isBusy = busyItemIds.has(item.id);
                        const isCopied = copiedId === item.id;
                        const showCustomTextTitle =
                          isText &&
                          item.name.trim().length > 0 &&
                          !displayText.startsWith(item.name.trim()) &&
                          item.name.trim() !== t("Text badge");

                        return (
                          <article
                            key={item.id}
                            className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-2.5"
                          >
                            {item.isImage ? (
                              <FileTransferImageThumb
                                item={item}
                                environmentId={effectiveEnvironmentId}
                                ariaLabel={t("Image preview aria", { name: item.name })}
                                onPreview={(target, src) =>
                                  setImagePreview({ item: target, initialSrc: src })
                                }
                              />
                            ) : (
                              <span className="inline-grid size-8 shrink-0 place-items-center rounded-lg bg-(--glimmer-seg)">
                                {renderFileTypeIcon(item)}
                              </span>
                            )}

                            <div className="min-w-0 flex-1 basis-32">
                              {isText ? (
                                <div>
                                  {showCustomTextTitle ? (
                                    <p className="truncate text-xs font-medium text-muted-foreground">
                                      {item.name}
                                    </p>
                                  ) : null}
                                  <p
                                    className={cn(
                                      "font-mono text-xs leading-4.5 break-words whitespace-pre-wrap text-foreground select-text",
                                      !isExpanded && "line-clamp-2",
                                    )}
                                  >
                                    {displayText}
                                  </p>
                                  {canExpand ? (
                                    <button
                                      type="button"
                                      disabled={isLoadingText}
                                      onClick={() => toggleExpandText(item)}
                                      className="mt-0.5 inline-flex cursor-pointer items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                                    >
                                      {isLoadingText ? <Spinner size="xs" /> : null}
                                      <span>
                                        {isExpanded ? t("Collapse text") : t("Expand text")}
                                      </span>
                                    </button>
                                  ) : null}
                                </div>
                              ) : (
                                <p className="truncate text-stardust-body leading-4.5 font-medium text-foreground">
                                  {item.name}
                                </p>
                              )}

                              <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs leading-4 text-muted-foreground">
                                <span className="glimmer-num">
                                  {isText
                                    ? resolvedFullText !== undefined
                                      ? `${t("Text badge")} ${t("{count} chars", { count: resolvedFullText.length })}`
                                      : `${t("Text badge")} ${formatFileTransferBytes(item.textSizeBytes ?? item.sizeBytes)}`
                                    : formatFileTransferBytes(item.sizeBytes)}
                                </span>
                                <span>{sourceLabel}</span>
                                {createdLabel ? <span>{createdLabel}</span> : null}
                                {expiry.label ? (
                                  <span
                                    className={cn(
                                      expiry.expired
                                        ? "text-(--glimmer-bad)"
                                        : expiry.soon
                                          ? "font-medium text-foreground"
                                          : "text-muted-foreground",
                                    )}
                                  >
                                    {expiry.label}
                                  </span>
                                ) : null}
                              </div>
                            </div>

                            <div className="ml-auto flex flex-wrap items-center gap-0.5">
                              <button
                                type="button"
                                disabled={isLoadingText || isBusy}
                                aria-label={t("Insert into composer")}
                                onClick={() => void handleInsertItemIntoComposer(item)}
                                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2 text-xs font-medium text-muted-foreground transition-colors duration-120 hover:bg-(--glimmer-hover) hover:text-foreground disabled:opacity-45"
                              >
                                <SendIcon aria-hidden className="size-3.5" />
                                <span className="hidden sm:inline">{text("Send to thread")}</span>
                              </button>
                              {isText ? (
                                <button
                                  type="button"
                                  disabled={isLoadingText}
                                  onClick={() => void handleCopyTextItem(item)}
                                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2 text-xs font-medium text-muted-foreground transition-colors duration-120 hover:bg-(--glimmer-hover) hover:text-foreground disabled:opacity-45"
                                >
                                  {isLoadingText ? (
                                    <Spinner size="xs" />
                                  ) : isCopied ? (
                                    <CheckIcon aria-hidden className="size-3.5" />
                                  ) : (
                                    <CopyIcon aria-hidden className="size-3.5" />
                                  )}
                                  <span>{isCopied ? t("Copied") : t("Copy text")}</span>
                                </button>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleDownloadItem(item)}
                                    className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2 text-xs font-medium text-muted-foreground transition-colors duration-120 hover:bg-(--glimmer-hover) hover:text-foreground disabled:opacity-45"
                                  >
                                    {isBusy ? <Spinner size="xs" /> : null}
                                    <span>{t("Download")}</span>
                                  </button>
                                  {isElectron ? (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      aria-label={t("Open folder")}
                                      onClick={() => void handleRevealItem(item)}
                                      className="inline-grid size-7 cursor-pointer place-items-center rounded-lg text-muted-foreground transition-colors duration-120 hover:bg-(--glimmer-hover) hover:text-foreground disabled:opacity-45"
                                    >
                                      <FolderOpenIcon aria-hidden className="size-3.5" />
                                    </button>
                                  ) : null}
                                </>
                              )}

                              <button
                                type="button"
                                disabled={isBusy}
                                aria-label={t("Delete")}
                                onClick={() => void handleDeleteItem(item)}
                                className="inline-grid size-7 cursor-pointer place-items-center rounded-lg text-muted-foreground/75 transition-colors duration-120 hover:bg-(--glimmer-hover) hover:text-(--glimmer-bad) disabled:opacity-45"
                              >
                                <Trash2Icon aria-hidden className="size-3.5" />
                              </button>
                            </div>
                          </article>
                        );
                      })}
                    </WorkspaceList>
                  </div>
                );
              })}

              <IncrementalLoadFooter
                locale={locale}
                shownCount={visibleDropboxItems.length}
                totalCount={items.length}
                stepSize={DROPBOX_ITEMS_LOAD_STEP}
                enabled={dropboxPaneVisible}
                scrollRootRef={dropboxScrollRef}
                onLoadMore={handleLoadMoreDropboxItems}
                onShowAll={handleShowAllDropboxItems}
              />
            </div>
          )}
        </div>
      </div>

      {draggingZone === "dropbox" ? (
        <div className="pointer-events-none absolute inset-3 z-20 flex items-center justify-center rounded-2xl border border-(--glimmer-lamp) bg-background/92">
          <div className="text-center">
            <p className="text-sm font-semibold text-foreground">{t("Drop overlay title")}</p>
            <p className="mt-1 text-xs text-muted-foreground">{t("Drop overlay subtitle")}</p>
          </div>
        </div>
      ) : null}
    </section>
  );
}
