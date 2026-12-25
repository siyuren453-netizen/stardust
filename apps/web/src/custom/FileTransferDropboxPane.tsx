import { useState } from "react";
import { useGT } from "gt-react";
import { requestConfirmDialog } from "../confirmDialog";
import { Checkbox } from "../components/ui/checkbox";
import { Input } from "../components/ui/input";
import {
  Select,
  SelectTrigger,
  SelectPopup,
  SelectItem,
  SelectValue,
} from "../components/ui/select";
import { useUiText } from "../i18n/useUiText";
import { cn } from "../lib/utils";
import {
  LONG_TEXT_EXPAND_THRESHOLD,
  renderFileTypeIcon,
  DROPBOX_ITEMS_LOAD_STEP,
} from "./fileTransferPagePresentation";
import { Textarea } from "../components/ui/textarea";
import { Spinner } from "../components/ui/spinner";
import { SendIcon, CheckIcon, Trash2Icon, UploadIcon } from "lucide-react";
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
import { useMediaQuery } from "../hooks/useMediaQuery";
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
  const gt = useGT();
  const [query, setQuery] = useState("");
  const [source, setSource] = useState("");
  const [type, setType] = useState("");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const sources = new Map(
    items.map((item) => [
      item.sourceClient,
      formatFileTransferSourceLabel(item.sourceClient, item.sourceLabel, locale),
    ]),
  );
  const needle = query.trim().toLowerCase();
  const filtered = items.filter(
    (item) =>
      (!source || item.sourceClient === source) &&
      (!type || type === (item.isImage ? "image" : item.kind)) &&
      (!needle ||
        [
          item.name,
          item.textContent ?? loadedTextById[item.id] ?? item.textPreview,
          item.sourceLabel,
        ].some((value) => value?.toLowerCase().includes(needle))),
  );
  const shown = filtered.slice(0, visibleDropboxItems.length);
  const selection = filtered.filter((item) => selected.has(item.id));
  async function runBatch(action: "delete" | "download") {
    if (
      action === "delete" &&
      !(await requestConfirmDialog(
        gt("Delete {count} selected transfers?", { count: selection.length }),
        { variant: "destructive" },
      ))
    )
      return;
    setBusy(true);
    for (const item of selection) {
      if (action === "delete") await handleDeleteItem(item);
      else await handleDownloadItem(item);
    }
    setBusy(false);
    setSelected(new Set());
  }
  const isTouch = useMediaQuery({ pointer: "coarse" });
  return (
    <section
      ref={dropboxScrollRef}
      onDragEnter={handleZoneDragEnter("dropbox")}
      onDragOver={handleZoneDragOver}
      onDragLeave={handleZoneDragLeave("dropbox")}
      onDrop={handleZoneDrop("dropbox")}
      className={cn(
        "relative min-h-0 min-w-0 overflow-y-auto border-(--glimmer-line)/65 px-5 py-4 @min-[900px]/transfer:block @min-[900px]/transfer:border-l",
        !dropboxPaneVisible && "hidden",
      )}
    >
      <div className="flex flex-col gap-3.5 pb-6">
        <div className="hidden items-baseline gap-2.5 @min-[900px]/transfer:flex">
          <h2 className="text-stardust-card leading-5.5 font-semibold text-foreground">
            {t("Tab dropbox")}
          </h2>
        </div>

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
        <div
          data-dropbox-upload-zone=""
          className={cn(
            "rounded-2xl transition-colors duration-120 ring-1 ring-inset",
            draggingZone === "dropbox"
              ? "bg-(--glimmer-lamp-ring) ring-(--glimmer-lamp)"
              : "bg-(--glimmer-raise)/60 ring-(--glimmer-line)/80 hover:bg-(--glimmer-hover)",
          )}
        >
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-2xl px-4 py-3 text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <UploadIcon aria-hidden className="size-4 shrink-0 text-(--glimmer-lamp-text)" />
            <span className="text-stardust-body text-muted-foreground">
              <strong className="font-medium text-foreground">
                {t(isTouch ? "Upload title touch" : "Upload title")}
              </strong>
              {" · "}
              <span className="tabular-nums">
                {t(isTouch ? "Upload subtitle touch" : "Upload subtitle", { limit: maxLimitLabel })}
              </span>
            </span>
          </button>
        </div>

        {/* Quick text snippet composer */}
        <div
          data-dropbox-text-composer=""
          className="flex flex-col gap-2 rounded-2xl bg-(--glimmer-raise)/55 p-3 ring-1 ring-inset ring-(--glimmer-line)/75"
        >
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
            <span className="text-xs text-muted-foreground">
              {t(isTouch ? "Shortcut hint touch" : "Shortcut hint")}
            </span>
            <button
              type="button"
              aria-label={t(sendingText ? "Sending text" : "Send text")}
              disabled={sendingText || textDraft.trim().length === 0}
              onClick={() => void handleSendText()}
              className={cn(
                "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors duration-120 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default disabled:opacity-64",
                textDraft.trim().length > 0
                  ? "bg-(--glimmer-inv) text-(--glimmer-inv-ink)"
                  : "border border-border/70 bg-secondary text-secondary-foreground",
              )}
            >
              {sendingText ? <Spinner size="xs" /> : <SendIcon aria-hidden className="size-3" />}
              <span>{sendingText ? t("Sending text") : t("Send text")}</span>
            </button>
          </div>
        </div>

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
          <div
            data-dropbox-list-toolbar=""
            className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-(--glimmer-line)/55 pb-2"
          >
            <p className="glimmer-num tabular-nums text-xs text-muted-foreground">
              {t("Retention policy", { days: retentionDays })}
            </p>
            <div className="flex items-center gap-1.5">
              <Button
                size="xs"
                variant="ghost-muted"
                disabled={clearingScope !== null}
                onClick={() => void handleClearScope("expired")}
              >
                {t("Clear expired")}
              </Button>
              {items.length > 0 ? (
                <Button
                  size="xs"
                  variant="ghost-destructive"
                  disabled={clearingScope !== null}
                  onClick={() => setClearAllDialogOpen(true)}
                >
                  {t("Clear all")}
                </Button>
              ) : null}
            </div>
          </div>

          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            <div className="min-w-28 flex-1">
              <Input
                size="compact"
                type="search"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setSelected(new Set());
                }}
                aria-label={gt("Search transfers")}
                placeholder={gt("Search transfers")}
              />
            </div>
            <Select
              value={source}
              onValueChange={(value) => {
                setSource(value ?? "");
                setSelected(new Set());
              }}
            >
              <SelectTrigger size="xs" variant="ghost" aria-label={gt("Filter by source")}>
                <SelectValue>
                  {source
                    ? sources.get(source as (typeof items)[number]["sourceClient"])
                    : gt("All sources")}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value="">{gt("All sources")}</SelectItem>
                {Array.from(sources, ([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            <Select
              value={type}
              onValueChange={(value) => {
                setType(value ?? "");
                setSelected(new Set());
              }}
            >
              <SelectTrigger size="xs" variant="ghost" aria-label={gt("Filter by type")}>
                <SelectValue>
                  {type === "file"
                    ? gt("Files")
                    : type === "image"
                      ? gt("Images")
                      : type === "text"
                        ? text("Text snippets")
                        : gt("All types")}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value="">{gt("All types")}</SelectItem>
                <SelectItem value="file">{gt("Files")}</SelectItem>
                <SelectItem value="image">{gt("Images")}</SelectItem>
                <SelectItem value="text">{text("Text snippets")}</SelectItem>
              </SelectPopup>
            </Select>
          </div>
          {filtered.length > 0 ? (
            <div className="mb-2 flex h-7 items-center gap-2 px-3.5 text-xs">
              <Checkbox
                aria-label={gt("Select all matching transfers")}
                disabled={busy}
                checked={selection.length === filtered.length}
                onCheckedChange={(checked) =>
                  setSelected(new Set(checked ? filtered.map((item) => item.id) : []))
                }
              />
              {selection.length > 0 ? (
                <>
                  <span className="tabular-nums">{selection.length}</span>
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void runBatch("download")}
                  >
                    {gt("Download selected")}
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost-destructive"
                    disabled={busy}
                    onClick={() => void runBatch("delete")}
                  >
                    {gt("Delete selected")}
                  </Button>
                </>
              ) : (
                <span>{gt("Select all matching transfers")}</span>
              )}
            </div>
          ) : null}
          {loading ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-muted-foreground">
              <Spinner size="md" tone="muted" />
              <p className="text-xs">{t("Loading items")}</p>
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-1.5 py-12 text-center">
              <p className="text-sm font-medium text-foreground">
                {items.length ? gt("No matching transfers") : t("Empty title")}
              </p>
            </div>
          ) : (
            <div>
              {(["file", "text"] as const).map((kind) => {
                const group = shown.filter((item) =>
                  kind === "text" ? item.kind === "text" : item.kind !== "text",
                );
                if (group.length === 0) return null;
                const totalInKind = filtered.filter((item) =>
                  kind === "text" ? item.kind === "text" : item.kind !== "text",
                ).length;
                return (
                  <section key={kind} className="mb-5 min-w-0">
                    <h3 className="mb-2 flex items-baseline gap-2 px-1 text-xs font-semibold text-muted-foreground">
                      <span>
                        {kind === "text" ? text("Text snippets") : text("Installers and files")}
                      </span>
                      <span className="tabular-nums font-normal">{totalInKind}</span>
                    </h3>
                    <div className="divide-y divide-(--glimmer-line)/50">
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
                            className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl px-2.5 py-2.5 transition-colors duration-120 hover:bg-(--glimmer-hover)"
                          >
                            <Checkbox
                              aria-label={gt("Select {name}", { name: item.name })}
                              disabled={busy || isBusy}
                              checked={selected.has(item.id)}
                              onCheckedChange={(checked) => {
                                const next = new Set(selected);
                                if (checked) next.add(item.id);
                                else next.delete(item.id);
                                setSelected(next);
                              }}
                            />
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
                              <span className="inline-flex size-5 shrink-0 items-center justify-center text-muted-foreground">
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
                                      "text-stardust-body font-medium break-words whitespace-pre-wrap text-foreground select-text",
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

                              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs leading-4 tabular-nums text-muted-foreground [&>*+*]:before:me-1.5 [&>*+*]:before:content-['·']">
                                <span className="glimmer-num tabular-nums">
                                  {isText
                                    ? resolvedFullText !== undefined
                                      ? `${t("Text badge")} ${t("{count} chars", { count: resolvedFullText.length })}`
                                      : `${t("Text badge")} ${formatFileTransferBytes(item.textSizeBytes ?? item.sizeBytes)}`
                                    : formatFileTransferBytes(item.sizeBytes)}
                                </span>
                                {createdLabel ? (
                                  <span className="tabular-nums">{createdLabel}</span>
                                ) : null}
                                <span>{sourceLabel}</span>
                                {expiry.label ? (
                                  <span
                                    className={cn(
                                      "tabular-nums",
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

                            <div className="ml-auto flex flex-wrap items-center gap-1.5">
                              <Button
                                size="compact"
                                variant="secondary"
                                disabled={isLoadingText || isBusy}
                                aria-label={t("Insert into composer")}
                                onClick={() => void handleInsertItemIntoComposer(item)}
                              >
                                {text("Send to thread")}
                              </Button>
                              {isText ? (
                                <Button
                                  size="compact"
                                  variant="outline"
                                  disabled={isLoadingText}
                                  onClick={() => void handleCopyTextItem(item)}
                                >
                                  {isLoadingText ? (
                                    <Spinner size="xs" />
                                  ) : isCopied ? (
                                    <CheckIcon aria-hidden />
                                  ) : null}
                                  {isCopied ? t("Copied") : t("Copy text")}
                                </Button>
                              ) : (
                                <>
                                  <Button
                                    size="compact"
                                    variant="outline"
                                    disabled={isBusy}
                                    onClick={() => void handleDownloadItem(item)}
                                  >
                                    {isBusy ? <Spinner size="xs" /> : null}
                                    {t("Save")}
                                  </Button>
                                  {isElectron ? (
                                    <Button
                                      size="compact"
                                      variant="outline"
                                      disabled={isBusy}
                                      onClick={() => void handleRevealItem(item)}
                                    >
                                      {t("Open folder")}
                                    </Button>
                                  ) : null}
                                </>
                              )}
                              <Button
                                size="icon-xs"
                                variant="ghost-destructive"
                                disabled={isBusy}
                                aria-label={t("Delete")}
                                onClick={() => void handleDeleteItem(item)}
                              >
                                <Trash2Icon aria-hidden />
                              </Button>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  </section>
                );
              })}

              <IncrementalLoadFooter
                locale={locale}
                shownCount={shown.length}
                totalCount={filtered.length}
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
