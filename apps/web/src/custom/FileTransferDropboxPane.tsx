import { useGT } from "gt-react";
import { CheckIcon, Trash2Icon, UploadIcon } from "lucide-react";

import { Button } from "../components/ui/button";
import { Spinner } from "../components/ui/spinner";
import { useUiText } from "../i18n/useUiText";
import { cn } from "../lib/utils";
import { DropboxUploadQueueSection } from "./FileTransferActivity";
import {
  formatFileTransferBytes,
  formatFileTransferRemainingExpiry,
  formatFileTransferSourceLabel,
  formatFileTransferTime,
  type FileTransferItem,
} from "./fileTransferClient";
import type { FileTransferHostViewProps } from "./FileTransferHostView";
import {
  DROPBOX_ITEMS_LOAD_STEP,
  LONG_TEXT_EXPAND_THRESHOLD,
  renderFileTypeIcon,
} from "./fileTransferPagePresentation";
import { FileTransferImageThumb } from "./FileTransferPreviews";
import { IncrementalLoadFooter } from "./FileTransferRows";

function fileKindTagLabel(item: FileTransferItem, gt: ReturnType<typeof useGT>): string {
  if (item.kind === "text") return gt("Text");
  if (item.isImage) return gt("Image");
  const lower = item.name.toLowerCase();
  if (lower.endsWith(".apk")) return gt("Android app");
  if (lower.endsWith(".ipa")) return gt("iOS app");
  if (/\.(xlsx|xls|csv)$/.test(lower)) return gt("Spreadsheet");
  if (/\.(docx|doc|pdf|md|txt)$/.test(lower)) return gt("Document");
  if (/\.(conf|json|yaml|yml|toml|ini|env)$/.test(lower)) return gt("Config");
  if (/\.(zip|tar|gz|7z|rar)$/.test(lower)) return gt("Archive");
  const ext = lower.includes(".") ? lower.split(".").pop()?.toUpperCase() : "";
  return ext && ext.length <= 5 ? ext : gt("File");
}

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
  const gt = useGT();
  const text = useUiText();

  if (!dropboxPaneVisible) return null;

  return (
    <div
      ref={dropboxScrollRef}
      onDragEnter={handleZoneDragEnter("dropbox")}
      onDragOver={handleZoneDragOver}
      onDragLeave={handleZoneDragLeave("dropbox")}
      onDrop={handleZoneDrop("dropbox")}
      className="relative flex flex-col gap-5"
    >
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

      <form
        className={cn(
          "a-transfer-bar",
          draggingZone === "dropbox" && "border-(--a-accent) ring-1 ring-(--a-accent)/30",
        )}
        onSubmit={(event) => {
          event.preventDefault();
          void handleSendText();
        }}
      >
        <button
          type="button"
          data-dropbox-upload-zone=""
          onClick={() => fileInputRef.current?.click()}
          className="a-transfer-drop"
          aria-label={gt("Drop files here or click to upload")}
        >
          <UploadIcon aria-hidden="true" className="size-3.5" />
          <span>{gt("Drop files here")}</span>
        </button>

        <span className="a-transfer-divider" aria-hidden="true" />

        <textarea
          ref={textInputRef}
          rows={1}
          value={textDraft}
          aria-label={t("Text input aria")}
          placeholder={gt("Type or paste text to sync across devices…")}
          onChange={(event) => setTextDraft(event.target.value)}
          onKeyDown={handleTextKeyDown}
          className="a-transfer-input min-h-6 max-h-20 resize-none border-0 bg-transparent py-0.5 leading-normal shadow-none outline-none ring-0 focus:outline-none focus:ring-0"
        />

        <span className="a-composer-right shrink-0">
          <span className="hidden whitespace-nowrap sm:inline">
            <span className="a-kbd">Enter</span> {gt("Send")}
          </span>
          <button
            type="submit"
            aria-label={t(sendingText ? "Sending text" : "Send text")}
            disabled={sendingText || textDraft.trim().length === 0}
            className="a-row-btn disabled:opacity-55"
          >
            {sendingText ? <Spinner size="xs" /> : null}
            <span>{sendingText ? t("Sending text") : t("Send text")}</span>
          </button>
        </span>
      </form>

      <DropboxUploadQueueSection environmentId={effectiveEnvironmentId} />

      {loadError ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-(--a-danger)/30 bg-(--a-danger)/8 px-3 py-2 text-xs text-(--a-danger)">
          <span className="min-w-0 flex-1 break-words">{loadError}</span>
          <Button size="xs" variant="ghost-muted" onClick={() => void fetchItems("manual")}>
            {t("Retry")}
          </Button>
        </div>
      ) : null}

      <section className="a-sec" aria-label={gt("Dropbox items")}>
        <div className="a-sec-head">
          <span className="a-tnum">
            {gt("Files & snippets")} · {items.length}
          </span>
          <span>{gt("Max {limit} per file", { limit: maxLimitLabel })}</span>
        </div>

        {loading ? (
          <div className="flex flex-col items-center justify-center gap-2 py-12 text-(--a-t3)">
            <Spinner size="md" tone="muted" />
            <p className="text-xs">{t("Loading items")}</p>
          </div>
        ) : items.length === 0 ? (
          <div className="a-approve-empty justify-center py-8">
            <span className="text-(--a-t3)">{t("Empty title")}</span>
          </div>
        ) : (
          <div className="a-transfer-list">
            {visibleDropboxItems.map((item) => {
              const isText = item.kind === "text";
              const resolvedFullText = isText
                ? (item.textContent ?? loadedTextById[item.id])
                : undefined;
              const displayText = isText ? (resolvedFullText ?? item.textPreview ?? item.name) : "";
              const needsFullTextFetch =
                isText && resolvedFullText === undefined && item.hasFullText === true;
              const isLoadingText = loadingTextIds.has(item.id);
              const canExpand =
                isText &&
                (needsFullTextFetch ||
                  displayText.length > LONG_TEXT_EXPAND_THRESHOLD ||
                  displayText.split("\n").length > 4);
              const isExpanded = expandedTextIds.has(item.id);
              const expiry = formatFileTransferRemainingExpiry(item.expiresAt, nowMs, locale);
              const createdLabel = formatFileTransferTime(item.createdAt, nowMs, locale);
              const sourceLabel = formatFileTransferSourceLabel(
                item.sourceClient,
                item.sourceLabel,
                locale,
              );
              const isBusy = busyItemIds.has(item.id);
              const isCopied = copiedId === item.id;
              const showExpiring = Boolean(expiry.label && (expiry.soon || expiry.expired));

              const primaryTitle = isText
                ? item.name.trim().length > 0 && item.name.trim() !== t("Text badge")
                  ? item.name
                  : displayText.split("\n")[0] || item.name
                : item.name;

              const sizeLabel = isText
                ? resolvedFullText !== undefined
                  ? t("{count} chars", { count: resolvedFullText.length })
                  : formatFileTransferBytes(item.textSizeBytes ?? item.sizeBytes)
                : formatFileTransferBytes(item.sizeBytes);

              return (
                <article key={item.id} className="a-file-row">
                  <div className="a-file-left">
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
                      <span className="a-file-icon" aria-hidden="true">
                        {renderFileTypeIcon(item)}
                      </span>
                    )}

                    <div className="a-file-info">
                      <div className="a-file-name-row">
                        <span className="a-file-name truncate">{primaryTitle}</span>
                        <span className="a-file-ext">{fileKindTagLabel(item, gt)}</span>
                      </div>

                      {isText && isExpanded ? (
                        <p className="mt-1 text-xs break-words whitespace-pre-wrap text-(--a-t2) select-text">
                          {displayText}
                        </p>
                      ) : null}

                      <div className="a-file-meta a-tnum">
                        <span>{sizeLabel}</span>
                        {createdLabel ? (
                          <>
                            <span>·</span>
                            <span>{createdLabel}</span>
                          </>
                        ) : null}
                        <span>·</span>
                        <span>{sourceLabel}</span>
                        {showExpiring ? (
                          <>
                            <span>·</span>
                            <span className="a-file-expiring">{expiry.label}</span>
                          </>
                        ) : null}
                        {canExpand ? (
                          <>
                            <span>·</span>
                            <button
                              type="button"
                              disabled={isLoadingText}
                              onClick={() => toggleExpandText(item)}
                              className="cursor-pointer text-(--a-t2) hover:text-(--a-t1)"
                            >
                              {isExpanded ? t("Collapse text") : t("Expand text")}
                            </button>
                          </>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  <div className="a-file-actions">
                    <button
                      type="button"
                      className="a-row-btn"
                      disabled={isLoadingText || isBusy}
                      aria-label={t("Insert into composer")}
                      onClick={() => void handleInsertItemIntoComposer(item)}
                    >
                      {text("Send to thread")}
                    </button>

                    {isText ? (
                      <button
                        type="button"
                        className="a-row-btn"
                        disabled={isLoadingText}
                        onClick={() => void handleCopyTextItem(item)}
                      >
                        {isLoadingText ? (
                          <Spinner size="xs" />
                        ) : isCopied ? (
                          <CheckIcon aria-hidden="true" className="size-3" />
                        ) : null}
                        <span>{isCopied ? t("Copied") : t("Copy text")}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="a-row-btn"
                        disabled={isBusy}
                        onClick={() => void handleDownloadItem(item)}
                      >
                        {isBusy ? <Spinner size="xs" /> : null}
                        <span>{t("Save")}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      className="a-icon-btn"
                      disabled={isBusy}
                      aria-label={t("Delete")}
                      onClick={() => void handleDeleteItem(item)}
                    >
                      <Trash2Icon aria-hidden="true" className="size-3.5" />
                    </button>
                  </div>
                </article>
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
      </section>

      {draggingZone === "dropbox" ? (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-xl border border-(--a-accent) bg-(--a-bg-card)/92">
          <div className="text-center">
            <p className="text-sm font-semibold text-(--a-t1)">{t("Drop overlay title")}</p>
            <p className="mt-1 text-xs text-(--a-t3)">{t("Drop overlay subtitle")}</p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
