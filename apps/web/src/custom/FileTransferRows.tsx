import type { EnvironmentId } from "@t3tools/contracts";
import { SendIcon, PencilIcon, ChevronRightIcon, EyeIcon, DownloadIcon } from "lucide-react";
import { LegendList } from "@legendapp/list/react";
import { memo, useRef, useEffect, useState } from "react";
import { Button } from "../components/ui/button";
import { Spinner } from "../components/ui/spinner";
import { toastManager } from "../components/ui/toast";
import { useStableCallback } from "../hooks/useStableCallback";
import {
  type HostFsEntry,
  formatHostFsModifiedTime,
  formatFileTransferBytes,
} from "./fileTransferClient";
import { useWebFileTransferSnapshot } from "./webFileTransferManager";
import {
  renderHostFsEntryIcon,
  formatSegmentedProgressCopy,
  formatLoadMoreCopy,
  formatShowAllCopy,
  formatTableHeaders,
} from "./fileTransferPagePresentation";

const HostFsEntryRow = memo(function HostFsEntryRow({
  entry,
  nowMs,
  locale,
  folderLabel,
  previewLabel,
  sendToChatLabel,
  renameLabel,
  downloadLabel,
  isDownloading,
  onOpenDirectory,
  onPreviewFile,
  onSendToComposer,
  onRenameEntry,
  onDownloadFile,
}: {
  readonly entry: HostFsEntry;
  readonly nowMs: number;
  readonly locale: "zh-CN" | "en";
  readonly folderLabel: string;
  readonly previewLabel: string;
  readonly sendToChatLabel: string;
  readonly renameLabel: string;
  readonly downloadLabel: string;
  readonly isDownloading: boolean;
  readonly onOpenDirectory: (nextPath: string) => void;
  readonly onPreviewFile: (target: HostFsEntry) => void;
  readonly onSendToComposer: (target: HostFsEntry) => void;
  readonly onRenameEntry: (target: HostFsEntry) => void;
  readonly onDownloadFile: (target: HostFsEntry) => void;
}) {
  const modifiedLabel = formatHostFsModifiedTime(entry.mtimeMs, nowMs, locale);
  const relativeHint =
    entry.relativePath && entry.relativePath !== entry.name ? entry.relativePath : null;

  if (entry.kind === "directory") {
    return (
      <div
        style={{ contentVisibility: "auto", containIntrinsicSize: "auto 34px" }}
        className="group grid min-h-[34px] w-full grid-cols-[16px_minmax(0,1fr)_72px_88px_112px] items-center gap-x-2.5 rounded-lg px-2 text-left text-stardust-body leading-4.5 text-foreground transition-colors duration-120 hover:bg-(--glimmer-hover) @max-[528px]/host-files:grid-cols-[16px_minmax(0,1fr)_auto] @max-[528px]/host-files:gap-x-2 @max-[528px]/host-files:py-1"
      >
        {renderHostFsEntryIcon(entry)}
        <button
          type="button"
          onClick={() => onOpenDirectory(entry.path)}
          className="inline-flex min-h-6 min-w-0 cursor-pointer items-center overflow-hidden rounded-sm text-left font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring @max-[528px]/host-files:col-span-2"
        >
          <span className="min-w-0 truncate @max-[528px]/host-files:whitespace-normal @max-[528px]/host-files:break-words">
            {entry.name}
          </span>
          {relativeHint ? (
            <span className="ml-1.5 shrink-0 text-2xs font-normal text-muted-foreground">
              {relativeHint}
            </span>
          ) : null}
        </button>
        <div className="contents @max-[528px]/host-files:col-start-2 @max-[528px]/host-files:flex @max-[528px]/host-files:min-w-0 @max-[528px]/host-files:flex-wrap @max-[528px]/host-files:gap-x-2">
          <span className="glimmer-num tabular-nums text-right text-xs whitespace-nowrap text-muted-foreground">
            {folderLabel}
          </span>
          <span className="tabular-nums text-right text-xs whitespace-nowrap text-muted-foreground">
            {modifiedLabel}
          </span>
        </div>
        <div className="flex items-center justify-end gap-0.5 @max-[528px]/host-files:col-start-3">
          <button
            type="button"
            aria-label={`${sendToChatLabel} ${entry.name}`}
            onClick={() => onSendToComposer(entry)}
            className="inline-grid size-7 cursor-pointer place-items-center rounded-md text-muted-foreground opacity-70 transition-[opacity,background-color,color] duration-120 hover:bg-(--glimmer-seg) hover:text-foreground hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring group-hover:opacity-100"
          >
            <SendIcon aria-hidden className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label={`${renameLabel} ${entry.name}`}
            onClick={() => onRenameEntry(entry)}
            className="inline-grid size-7 cursor-pointer place-items-center rounded-md text-muted-foreground opacity-70 transition-[opacity,background-color,color] duration-120 hover:bg-(--glimmer-seg) hover:text-foreground hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring group-hover:opacity-100"
          >
            <PencilIcon aria-hidden className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label={entry.name}
            onClick={() => onOpenDirectory(entry.path)}
            className="inline-grid size-7 cursor-pointer place-items-center rounded-md text-muted-foreground/60 hover:bg-(--glimmer-seg) hover:text-foreground"
          >
            <ChevronRightIcon aria-hidden className="size-3.5" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      style={{ contentVisibility: "auto", containIntrinsicSize: "auto 34px" }}
      className="group grid min-h-[34px] grid-cols-[16px_minmax(0,1fr)_72px_88px_112px] items-center gap-x-2.5 rounded-lg px-2 text-stardust-body leading-4.5 text-foreground transition-colors duration-120 hover:bg-(--glimmer-hover) @max-[528px]/host-files:grid-cols-[16px_minmax(0,1fr)_auto] @max-[528px]/host-files:gap-x-2 @max-[528px]/host-files:py-1"
    >
      {renderHostFsEntryIcon(entry)}
      <div className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap @max-[528px]/host-files:col-span-2 @max-[528px]/host-files:whitespace-normal @max-[528px]/host-files:break-words">
        <span>{entry.name}</span>
        {relativeHint ? (
          <span className="ml-1.5 text-2xs text-muted-foreground">{relativeHint}</span>
        ) : null}
      </div>
      <div className="contents @max-[528px]/host-files:col-start-2 @max-[528px]/host-files:flex @max-[528px]/host-files:min-w-0 @max-[528px]/host-files:flex-wrap @max-[528px]/host-files:gap-x-2">
        <span className="glimmer-num tabular-nums text-right text-xs whitespace-nowrap text-muted-foreground">
          {formatFileTransferBytes(entry.size)}
        </span>
        <span className="tabular-nums text-right text-xs whitespace-nowrap text-muted-foreground">
          {modifiedLabel}
        </span>
      </div>
      <div className="flex items-center justify-end gap-0.5 @max-[528px]/host-files:col-start-3">
        <button
          type="button"
          aria-label={`${previewLabel} ${entry.name}`}
          onClick={() => onPreviewFile(entry)}
          className="inline-grid size-7 cursor-pointer place-items-center rounded-md text-muted-foreground opacity-70 transition-[opacity,background-color,color] duration-120 hover:bg-(--glimmer-seg) hover:text-foreground hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring group-hover:opacity-100"
        >
          <EyeIcon aria-hidden className="size-3.5" />
        </button>
        <button
          type="button"
          aria-label={`${sendToChatLabel} ${entry.name}`}
          onClick={() => onSendToComposer(entry)}
          className="inline-grid size-7 cursor-pointer place-items-center rounded-md text-muted-foreground opacity-70 transition-[opacity,background-color,color] duration-120 hover:bg-(--glimmer-seg) hover:text-foreground hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring group-hover:opacity-100"
        >
          <SendIcon aria-hidden className="size-3.5" />
        </button>
        <button
          type="button"
          aria-label={`${renameLabel} ${entry.name}`}
          onClick={() => onRenameEntry(entry)}
          className="inline-grid size-7 cursor-pointer place-items-center rounded-md text-muted-foreground opacity-70 transition-[opacity,background-color,color] duration-120 hover:bg-(--glimmer-seg) hover:text-foreground hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring group-hover:opacity-100"
        >
          <PencilIcon aria-hidden className="size-3.5" />
        </button>
        <button
          type="button"
          disabled={isDownloading}
          aria-label={`${downloadLabel} ${entry.name}`}
          onClick={() => onDownloadFile(entry)}
          className="inline-grid size-7 cursor-pointer place-items-center rounded-md text-muted-foreground opacity-70 transition-[opacity,background-color,color] duration-120 hover:bg-(--glimmer-seg) hover:text-foreground hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50 group-hover:opacity-100"
        >
          {isDownloading ? (
            <Spinner size="xs" />
          ) : (
            <DownloadIcon aria-hidden className="size-3.5" />
          )}
        </button>
      </div>
    </div>
  );
});

export function IncrementalLoadFooter({
  locale,
  shownCount,
  totalCount,
  stepSize,
  enabled,
  scrollRootRef,
  onLoadMore,
  onShowAll,
}: {
  readonly locale: "zh-CN" | "en";
  readonly shownCount: number;
  readonly totalCount: number;
  readonly stepSize: number;
  readonly enabled: boolean;
  readonly scrollRootRef: { readonly current: HTMLDivElement | null };
  readonly onLoadMore: () => void;
  readonly onShowAll: () => void;
}) {
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const stableLoadMore = useStableCallback(onLoadMore);
  const remaining = Math.max(0, totalCount - shownCount);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Observes scroll sentinel intersection to append the next page of directory items incrementally.
  useEffect(() => {
    if (!enabled || remaining <= 0 || typeof IntersectionObserver === "undefined") {
      return;
    }
    const target = sentinelRef.current;
    if (!target) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((item) => item.isIntersecting)) {
          stableLoadMore();
        }
      },
      {
        root: scrollRootRef.current,
        rootMargin: "320px 0px",
      },
    );
    observer.observe(target);
    return () => {
      observer.disconnect();
    };
  }, [enabled, remaining, scrollRootRef, stableLoadMore]);

  if (remaining <= 0) {
    return null;
  }

  const nextBatch = Math.min(stepSize, remaining);
  return (
    <div
      ref={sentinelRef}
      className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-(--glimmer-line) pt-2.5 text-xs text-muted-foreground"
    >
      <span className="glimmer-num">
        {formatSegmentedProgressCopy(locale, shownCount, totalCount)}
      </span>
      <div className="flex items-center gap-1.5">
        <Button size="xs" variant="ghost-muted" onClick={onLoadMore}>
          {formatLoadMoreCopy(locale, nextBatch, remaining)}
        </Button>
        {remaining > stepSize ? (
          <Button size="xs" variant="ghost-muted" onClick={onShowAll}>
            {formatShowAllCopy(locale)}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function HostFsEntriesTable({
  entries,
  environmentId,
  nowMs,
  locale,
  folderLabel,
  previewLabel,
  sendToChatLabel,
  renameLabel,
  downloadLabel,
  scrollElementRef,
  onOpenDirectory,
  onPreviewFile,
  onSendToComposer,
  onRenameEntry,
  onDownloadFile,
}: {
  readonly entries: readonly HostFsEntry[];
  readonly environmentId: EnvironmentId | null;
  readonly scrollElementRef: { readonly current: HTMLDivElement | null };
  readonly nowMs: number;
  readonly locale: "zh-CN" | "en";
  readonly folderLabel: string;
  readonly previewLabel: string;
  readonly sendToChatLabel: string;
  readonly renameLabel: string;
  readonly downloadLabel: string;
  readonly onOpenDirectory: (nextPath: string) => void;
  readonly onPreviewFile: (target: HostFsEntry) => void;
  readonly onSendToComposer: (target: HostFsEntry) => void;
  readonly onRenameEntry: (target: HostFsEntry) => void;
  readonly onDownloadFile: (target: HostFsEntry) => void;
}) {
  const activeDownloadPaths = new Set(
    useWebFileTransferSnapshot()
      .activeHostDownloads.filter((download) => (download.environmentId ?? null) === environmentId)
      .map((download) => download.path),
  );
  const [scrollElement, setScrollElement] = useState<HTMLElement | null>(null);

  function attachTable(node: HTMLDivElement | null) {
    if (!node) return;
    let attached = true;
    // If both mount in the same commit, the pane's ref attaches after the table's.
    queueMicrotask(() => {
      if (attached) setScrollElement(scrollElementRef.current);
    });
    return () => {
      attached = false;
    };
  }

  const cols = formatTableHeaders(locale);
  return (
    <div ref={attachTable} className="@container/host-files -mx-2">
      <div className="grid h-7 @max-[528px]/host-files:hidden grid-cols-[16px_minmax(0,1fr)_72px_88px_112px] items-center gap-x-2.5 border-b border-(--glimmer-line)/65 px-2 text-xs font-medium text-muted-foreground select-none">
        <span />
        <span>{cols.name}</span>
        <span className="text-right">{cols.size}</span>
        <span className="text-right">{cols.modified}</span>
        <span />
      </div>
      <div className="pt-0.5">
        <LegendList<HostFsEntry>
          data={entries}
          keyExtractor={(entry) => entry.path}
          extraData={activeDownloadPaths}
          scrollElement={scrollElement}
          estimatedItemSize={34}
          renderItem={({ item }) => (
            <HostFsEntryRow
              entry={item}
              nowMs={nowMs}
              locale={locale}
              folderLabel={folderLabel}
              previewLabel={previewLabel}
              sendToChatLabel={sendToChatLabel}
              renameLabel={renameLabel}
              downloadLabel={downloadLabel}
              isDownloading={item.kind === "file" && activeDownloadPaths.has(item.path)}
              onOpenDirectory={onOpenDirectory}
              onPreviewFile={onPreviewFile}
              onSendToComposer={onSendToComposer}
              onRenameEntry={onRenameEntry}
              onDownloadFile={onDownloadFile}
            />
          )}
        />
      </div>
    </div>
  );
}

export type TransferToast = Parameters<typeof toastManager.add>[0];
