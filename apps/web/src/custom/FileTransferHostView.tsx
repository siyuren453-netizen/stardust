import { FileTransferDropboxPane } from "./FileTransferDropboxPane";
import { FileTransferHostDialogs } from "./FileTransferHostDialogs";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ServerIcon,
  RefreshCwIcon,
  HardDriveIcon,
  ChevronRightIcon,
  CornerLeftUpIcon,
  FolderPlusIcon,
  UploadIcon,
  SearchIcon,
  XIcon,
  FolderSearchIcon,
  FolderOpenIcon,
  ArrowDownWideNarrowIcon,
} from "lucide-react";
import { useUiText } from "../i18n/useUiText";

import { Button } from "../components/ui/button";

import { InputGroup, InputGroupAddon, InputGroupInput } from "../components/ui/input-group";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectPopup,
  SelectItem,
} from "../components/ui/select";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { SidebarInset } from "../components/ui/sidebar";
import { Spinner } from "../components/ui/spinner";

import { cn } from "../lib/utils";

import { normalizePathForCompare, HOST_ENTRIES_LOAD_STEP } from "./fileTransferPagePresentation";
import { HostTransferActivitySection } from "./FileTransferActivity";
import { HostFsEntriesTable, IncrementalLoadFooter } from "./FileTransferRows";

import type { useFileTransferHostData } from "./useFileTransferHostData";
import type { useFileTransferHostActions } from "./useFileTransferHostActions";

export type FileTransferHostViewProps = Pick<
  ReturnType<typeof useFileTransferHostData>,
  | "inactiveHost"
  | "workspaceRef"
  | "t"
  | "allTargets"
  | "effectiveEnvironmentId"
  | "onSelectHost"
  | "labelById"
  | "pastingClipboard"
  | "handleRefresh"
  | "isWideSplit"
  | "activeTab"
  | "onSwitchTab"
  | "items"
  | "hostScrollRef"
  | "hostTotalCount"
  | "hostListError"
  | "hostSkippedCount"
  | "hostRootsLoading"
  | "hostRoots"
  | "hostRootsError"
  | "loadHostRoots"
  | "navigateHostDirectory"
  | "hostParentPath"
  | "hostListLoading"
  | "hostPath"
  | "setMkdirNameDraft"
  | "setMkdirDialogOpen"
  | "hostUploadInputId"
  | "hostUploadInputRef"
  | "enqueueHostFiles"
  | "hostSearchDraft"
  | "hostRecursiveSearch"
  | "setHostSearchDraft"
  | "hostSearchQueryRef"
  | "setHostSearchQuery"
  | "loadHostDirectory"
  | "hostSort"
  | "setHostSearchTruncated"
  | "setHostSearchScannedCount"
  | "handleToggleRecursiveSearch"
  | "handleHostSortChange"
  | "hostSearchQuery"
  | "hostEffectiveSort"
  | "hostSearchTruncated"
  | "hostSearchScannedCount"
  | "hostEntries"
  | "nowMs"
  | "locale"
  | "setHostPreviewEntry"
  | "handleSendHostEntryToComposer"
  | "handleOpenRenameDialog"
  | "handleDownloadHostEntry"
  | "hostNextCursor"
  | "draggingZone"
  | "dropboxScrollRef"
  | "fileInputId"
  | "fileInputRef"
  | "enqueueFiles"
  | "textInputRef"
  | "textDraft"
  | "setTextDraft"
  | "sendingText"
  | "loadError"
  | "fetchItems"
  | "retentionDays"
  | "clearingScope"
  | "setClearAllDialogOpen"
  | "loading"
  | "loadedTextById"
  | "loadingTextIds"
  | "expandedTextIds"
  | "busyItemIds"
  | "copiedId"
  | "setImagePreview"
  | "keepAliveHidden"
  | "imagePreview"
  | "hostPreviewEntry"
  | "notify"
  | "mkdirDialogOpen"
  | "mkdirSubmitting"
  | "mkdirNameDraft"
  | "handleCreateFolderSubmit"
  | "renameTarget"
  | "renameSubmitting"
  | "setRenameTarget"
  | "renameDraft"
  | "setRenameDraft"
  | "handleRenameSubmit"
  | "clearAllDialogOpen"
> &
  Pick<
    ReturnType<typeof useFileTransferHostActions>,
    | "effectiveConnectionState"
    | "statusLabel"
    | "handlePasteAndSendClipboard"
    | "headerRefreshing"
    | "handleZoneDragEnter"
    | "handleZoneDragOver"
    | "handleZoneDragLeave"
    | "handleZoneDrop"
    | "hostPaneVisible"
    | "normalizedHostPath"
    | "visibleBreadcrumbs"
    | "visibleHostEntries"
    | "handleLoadMoreHostEntries"
    | "handleShowAllHostEntries"
    | "activeFolderDisplayName"
    | "dropboxPaneVisible"
    | "maxLimitLabel"
    | "handleTextKeyDown"
    | "handleSendText"
    | "handleClearScope"
    | "visibleDropboxItems"
    | "toggleExpandText"
    | "handleInsertItemIntoComposer"
    | "handleCopyTextItem"
    | "handleDownloadItem"
    | "handleRevealItem"
    | "handleDeleteItem"
    | "handleLoadMoreDropboxItems"
    | "handleShowAllDropboxItems"
  >;

export function FileTransferHostView({
  inactiveHost,
  workspaceRef,
  t,
  effectiveConnectionState,
  statusLabel,
  allTargets,
  effectiveEnvironmentId,
  onSelectHost,
  labelById,
  pastingClipboard: _pastingClipboard,
  handlePasteAndSendClipboard: _handlePasteAndSendClipboard,
  headerRefreshing,
  handleRefresh,
  isWideSplit: _isWideSplit,
  activeTab,
  onSwitchTab,
  items,
  hostScrollRef,
  handleZoneDragEnter,
  handleZoneDragOver,
  handleZoneDragLeave,
  handleZoneDrop,
  hostPaneVisible,
  hostTotalCount,
  hostListError,
  hostSkippedCount,
  hostRootsLoading,
  hostRoots,
  hostRootsError,
  loadHostRoots,
  normalizedHostPath,
  navigateHostDirectory,
  visibleBreadcrumbs,
  hostParentPath,
  hostListLoading,
  hostPath,
  setMkdirNameDraft,
  setMkdirDialogOpen,
  hostUploadInputId,
  hostUploadInputRef,
  enqueueHostFiles,
  hostSearchDraft,
  hostRecursiveSearch,
  setHostSearchDraft,
  hostSearchQueryRef,
  setHostSearchQuery,
  loadHostDirectory,
  hostSort,
  setHostSearchTruncated,
  setHostSearchScannedCount,
  handleToggleRecursiveSearch,
  handleHostSortChange,
  hostSearchQuery,
  hostEffectiveSort,
  hostSearchTruncated,
  hostSearchScannedCount,
  hostEntries,
  visibleHostEntries,
  nowMs,
  locale,
  setHostPreviewEntry,
  handleSendHostEntryToComposer,
  handleOpenRenameDialog,
  handleDownloadHostEntry,
  handleLoadMoreHostEntries,
  handleShowAllHostEntries,
  hostNextCursor,
  draggingZone,
  activeFolderDisplayName,
  dropboxScrollRef,
  dropboxPaneVisible: _dropboxPaneVisible,
  fileInputId,
  fileInputRef,
  enqueueFiles,
  maxLimitLabel,
  textInputRef,
  textDraft,
  setTextDraft,
  handleTextKeyDown,
  sendingText,
  handleSendText,
  loadError,
  fetchItems,
  retentionDays,
  clearingScope,
  handleClearScope,
  setClearAllDialogOpen,
  loading,
  visibleDropboxItems,
  loadedTextById,
  loadingTextIds,
  expandedTextIds,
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
  keepAliveHidden,
  imagePreview,
  hostPreviewEntry,
  notify,
  mkdirDialogOpen,
  mkdirSubmitting,
  mkdirNameDraft,
  handleCreateFolderSubmit,
  renameTarget,
  renameSubmitting,
  setRenameTarget,
  renameDraft,
  setRenameDraft,
  handleRenameSubmit,
  clearAllDialogOpen,
}: FileTransferHostViewProps) {
  const gt = useGT();
  const text = useUiText();
  if (inactiveHost) return null;

  const rootLabel = (root: (typeof hostRoots)[number]) => {
    switch (root.id) {
      case "downloads":
        return t("Root downloads");
      case "desktop":
        return t("Root desktop");
      case "documents":
        return t("Root documents");
      case "home":
        return t("Root home");
      default:
        return root.label;
    }
  };

  const showDropbox = activeTab === "dropbox";
  const showHostFs = activeTab === "host-fs";
  const syncSubtitle =
    effectiveConnectionState === "connected"
      ? gt("Live sync · Computer & paired phones")
      : statusLabel;

  return (
    <SidebarInset className="overscroll-y-none">
      <div className="a-page-shell">
        <div ref={workspaceRef} className="@container/transfer a-page-scroll">
          <div className="a-page-inner a-page-inner--narrow">
            <header className="a-page-head">
              <div className="a-page-head-left">
                <h1 className="a-page-title">{t("File transfer")}</h1>
                <span className="a-page-sub">{syncSubtitle}</span>
              </div>

              <div className="a-page-actions">
                {allTargets.length > 1 && effectiveEnvironmentId ? (
                  <Select
                    value={effectiveEnvironmentId}
                    onValueChange={(value) => {
                      if (value) onSelectHost(value as EnvironmentId);
                    }}
                  >
                    <SelectTrigger
                      size="compact"
                      variant="ghost"
                      aria-label={t("Select host")}
                      className="min-w-0 max-w-28 sm:max-w-44"
                    >
                      <ServerIcon className="size-3.5 shrink-0 opacity-70" aria-hidden />
                      <SelectValue>
                        {labelById.get(effectiveEnvironmentId) ?? effectiveEnvironmentId}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {allTargets.map((target) => (
                        <SelectItem key={target.environmentId} value={target.environmentId}>
                          {target.label}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                ) : null}

                <button
                  type="button"
                  className="a-icon-btn"
                  disabled={headerRefreshing}
                  aria-label={t("Refresh")}
                  onClick={handleRefresh}
                >
                  {headerRefreshing ? (
                    <Spinner size="xs" />
                  ) : (
                    <RefreshCwIcon aria-hidden="true" className="size-3.5" />
                  )}
                </button>

                <button
                  type="button"
                  className="a-btn-primary"
                  aria-label={text("Upload file")}
                  onClick={() => (showDropbox ? fileInputRef : hostUploadInputRef).current?.click()}
                >
                  <UploadIcon aria-hidden="true" className="size-3.5" />
                  <span>{text("Upload file")}</span>
                </button>
              </div>
            </header>

            <div className="a-usage-toolbar" data-dropbox-list-toolbar="">
              <div className="a-seg" role="tablist" aria-label={t("File transfer")}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={showDropbox}
                  aria-pressed={showDropbox}
                  className="a-seg-btn a-tnum"
                  onClick={() => onSwitchTab("dropbox")}
                >
                  {t("Tab dropbox")} {items.length}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={showHostFs}
                  aria-pressed={showHostFs}
                  className="a-seg-btn"
                  onClick={() => onSwitchTab("host-fs")}
                >
                  {t("Tab host files")}
                </button>
              </div>

              {showDropbox ? (
                <div className="a-page-actions">
                  <span className="a-page-sub a-tnum">
                    {t("Retention policy", { days: retentionDays })}
                  </span>
                  <button
                    type="button"
                    className="a-btn-ghost"
                    disabled={clearingScope !== null}
                    onClick={() => void handleClearScope("expired")}
                  >
                    {t("Clear expired")}
                  </button>
                  <button
                    type="button"
                    className="a-btn-ghost"
                    disabled={clearingScope !== null || items.length === 0}
                    onClick={() => setClearAllDialogOpen(true)}
                  >
                    {t("Clear all")}
                  </button>
                </div>
              ) : null}
            </div>

            {/* Host PC Filesystem tab */}
            <section
              ref={hostScrollRef}
              onDragEnter={handleZoneDragEnter("host-fs")}
              onDragOver={handleZoneDragOver}
              onDragLeave={handleZoneDragLeave("host-fs")}
              onDrop={handleZoneDrop("host-fs")}
              className={cn("relative min-w-0", !showHostFs && "hidden")}
            >
              <div className="flex flex-col gap-3 pb-6">
                <div className="hidden items-baseline gap-2.5 @min-[900px]/transfer:flex">
                  <h2 className="text-stardust-card leading-5.5 font-semibold text-foreground">
                    {t("Tab host files")}
                  </h2>
                  {hostTotalCount > 0 && !hostListError ? (
                    <span className="glimmer-num text-xs text-muted-foreground">
                      {hostSkippedCount > 0
                        ? t("Host summary skipped", {
                            count: hostTotalCount,
                            skipped: hostSkippedCount,
                          })
                        : t("Host summary", { count: hostTotalCount })}
                    </span>
                  ) : null}
                </div>

                {/* Frameless root tabs */}
                {hostRootsLoading && hostRoots.length === 0 ? (
                  <div className="flex items-center gap-2 py-1 text-xs text-muted-foreground">
                    <Spinner size="xs" tone="muted" />
                    <span>{t("Host roots loading")}</span>
                  </div>
                ) : hostRootsError && hostRoots.length === 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-(--glimmer-line) pb-2.5 text-xs text-(--glimmer-bad)">
                    <span className="min-w-0 flex-1 break-words">{hostRootsError}</span>
                    <Button
                      size="xs"
                      variant="ghost-muted"
                      onClick={() => void loadHostRoots(true)}
                    >
                      {t("Retry")}
                    </Button>
                  </div>
                ) : hostRoots.length > 0 ? (
                  <div
                    role="tablist"
                    aria-label={t("Tab host files")}
                    className="-ml-2.5 hidden items-center gap-0.5 overflow-x-auto @min-[900px]/transfer:flex [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                  >
                    {hostRoots.map((root) => {
                      const isSelected =
                        normalizedHostPath.length > 0 &&
                        normalizedHostPath === normalizePathForCompare(root.path);
                      return (
                        <button
                          key={root.id}
                          type="button"
                          role="tab"
                          aria-selected={isSelected}
                          onClick={() => navigateHostDirectory(root.path)}
                          className={cn(
                            "inline-flex h-[26px] shrink-0 cursor-pointer items-center rounded-composer-control px-2.5 text-xs leading-6.5 font-medium whitespace-nowrap transition-colors duration-120 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                            isSelected
                              ? "bg-(--glimmer-pick-desk) text-foreground"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {rootLabel(root)}
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                <div className="flex min-w-0 items-center gap-1.5">
                  {hostRoots.length > 0 ? (
                    <div className="shrink-0 @min-[900px]/transfer:hidden">
                      <Select
                        value={null}
                        onValueChange={(path) => {
                          if (path) navigateHostDirectory(path);
                        }}
                      >
                        <SelectTrigger
                          size="compact"
                          variant="ghost"
                          aria-label={t("Quick folders")}
                        >
                          <HardDriveIcon aria-hidden className="size-3.5" />
                        </SelectTrigger>
                        <SelectPopup>
                          {hostRoots.map((root) => (
                            <SelectItem key={root.id} value={root.path}>
                              {rootLabel(root)}
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                    </div>
                  ) : null}
                  {visibleBreadcrumbs.length > 0 ? (
                    <nav
                      aria-label={t("Breadcrumb aria")}
                      className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto text-stardust-body leading-4.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                    >
                      {visibleBreadcrumbs.map((crumb, index) => {
                        const isLast = index === visibleBreadcrumbs.length - 1;
                        return (
                          <div key={crumb.path} className="flex shrink-0 items-center gap-1">
                            {index > 0 ? (
                              <ChevronRightIcon
                                aria-hidden
                                className="size-3 shrink-0 text-muted-foreground/50"
                              />
                            ) : null}
                            <button
                              type="button"
                              disabled={isLast}
                              onClick={() => navigateHostDirectory(crumb.path)}
                              className={cn(
                                "rounded-md px-1 py-0.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                                isLast
                                  ? "cursor-default font-medium text-foreground"
                                  : "cursor-pointer text-muted-foreground hover:bg-(--glimmer-hover) hover:text-foreground",
                              )}
                            >
                              {crumb.name}
                            </button>
                          </div>
                        );
                      })}
                    </nav>
                  ) : (
                    <span className="flex-1" />
                  )}

                  <div className="flex shrink-0 items-center gap-1">
                    <SharedTooltipTrigger
                      label={t("Parent folder")}
                      render={
                        <button
                          type="button"
                          aria-label={t("Parent folder")}
                          disabled={hostParentPath === null || hostListLoading}
                          onClick={() => {
                            if (hostParentPath !== null) {
                              navigateHostDirectory(hostParentPath);
                            }
                          }}
                          className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap text-muted-foreground transition-colors duration-120 hover:bg-(--glimmer-hover) hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
                        >
                          <CornerLeftUpIcon aria-hidden className="size-3.5" />
                          <span className="hidden @min-[900px]/transfer:inline">
                            {t("Parent folder")}
                          </span>
                        </button>
                      }
                    />

                    <SharedTooltipTrigger
                      label={t("New folder")}
                      render={
                        <button
                          type="button"
                          aria-label={t("New folder")}
                          disabled={!hostPath}
                          onClick={() => {
                            setMkdirNameDraft("");
                            setMkdirDialogOpen(true);
                          }}
                          className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap text-muted-foreground transition-colors duration-120 hover:bg-(--glimmer-hover) hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
                        >
                          <FolderPlusIcon aria-hidden className="size-3.5" />
                          <span className="hidden @min-[900px]/transfer:inline">
                            {t("New folder")}
                          </span>
                        </button>
                      }
                    />

                    <input
                      id={hostUploadInputId}
                      ref={hostUploadInputRef}
                      type="file"
                      multiple
                      aria-label={t("Choose host upload files aria")}
                      className="sr-only"
                      onChange={(event) => {
                        const selected = Array.from(event.target.files ?? []);
                        if (selected.length > 0) {
                          enqueueHostFiles(selected);
                        }
                        event.target.value = "";
                      }}
                    />
                    <SharedTooltipTrigger
                      label={t("Upload to folder")}
                      render={
                        <button
                          type="button"
                          aria-label={t("Upload to folder")}
                          disabled={!hostPath}
                          onClick={() => hostUploadInputRef.current?.click()}
                          className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg bg-(--glimmer-seg) px-2.5 text-xs font-medium whitespace-nowrap text-foreground transition-colors duration-120 hover:bg-(--glimmer-seg-on) disabled:pointer-events-none disabled:opacity-40"
                        >
                          <UploadIcon aria-hidden className="size-3.5" />
                          <span className="hidden @min-[900px]/transfer:inline">
                            {t("Upload to folder")}
                          </span>
                        </button>
                      }
                    />
                  </div>
                </div>

                <div className="flex min-w-0 items-center gap-1.5 @min-[900px]/transfer:flex-wrap">
                  <InputGroup className="min-w-0 flex-1 @min-[900px]/transfer:min-w-32">
                    <InputGroupAddon align="inline-start">
                      <SearchIcon aria-hidden className="size-3.5 text-muted-foreground" />
                    </InputGroupAddon>
                    <InputGroupInput
                      size="compact"
                      type="text"
                      value={hostSearchDraft}
                      aria-label={t("Search folder aria")}
                      placeholder={
                        hostRecursiveSearch
                          ? t("Recursive search placeholder")
                          : t("Search folder placeholder")
                      }
                      onChange={(event) => setHostSearchDraft(event.currentTarget.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && hostPath) {
                          const trimmed = hostSearchDraft.trim();
                          hostSearchQueryRef.current = trimmed;
                          setHostSearchQuery(trimmed);
                          void loadHostDirectory(hostPath, trimmed, hostSort, hostRecursiveSearch);
                        }
                      }}
                    />
                    {hostSearchDraft.length > 0 ? (
                      <InputGroupAddon align="inline-end">
                        <button
                          type="button"
                          aria-label={t("Clear search")}
                          onClick={() => {
                            setHostSearchDraft("");
                            setHostSearchQuery("");
                            hostSearchQueryRef.current = "";
                            setHostSearchTruncated(false);
                            setHostSearchScannedCount(0);
                            if (hostPath) {
                              void loadHostDirectory(hostPath, "", hostSort, false);
                            }
                          }}
                          className="inline-grid size-5 shrink-0 cursor-pointer place-items-center rounded-sm text-muted-foreground hover:text-foreground"
                        >
                          <XIcon aria-hidden className="size-3.5" />
                        </button>
                      </InputGroupAddon>
                    ) : null}
                  </InputGroup>

                  <SharedTooltipTrigger
                    label={t("Recursive search")}
                    render={
                      <button
                        type="button"
                        aria-pressed={hostRecursiveSearch}
                        aria-label={t("Recursive search")}
                        onClick={handleToggleRecursiveSearch}
                        className={cn(
                          "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 self-start rounded-lg border px-2.5 text-xs font-medium whitespace-nowrap transition-colors duration-120 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:self-auto",
                          hostRecursiveSearch
                            ? "border-(--glimmer-line-strong) bg-(--glimmer-pick-desk) text-foreground"
                            : "border-(--glimmer-line) bg-transparent text-muted-foreground hover:bg-(--glimmer-hover) hover:text-foreground",
                        )}
                      >
                        <FolderSearchIcon aria-hidden className="size-3.5" />
                        <span className="hidden @min-[900px]/transfer:inline">
                          {t("Recursive search")}
                        </span>
                      </button>
                    }
                  />

                  <div className="shrink-0 @min-[900px]/transfer:hidden">
                    <Select
                      value={hostSort}
                      onValueChange={(sort) => {
                        if (sort === "mtime" || sort === "name") handleHostSortChange(sort);
                      }}
                    >
                      <SelectTrigger size="compact" variant="ghost" aria-label={t("Sort files")}>
                        <ArrowDownWideNarrowIcon aria-hidden className="size-3.5" />
                      </SelectTrigger>
                      <SelectPopup>
                        <SelectItem value="mtime">{t("Sort latest")}</SelectItem>
                        <SelectItem value="name">{t("Sort name")}</SelectItem>
                      </SelectPopup>
                    </Select>
                  </div>

                  <div
                    role="group"
                    aria-label={t("Sort latest")}
                    className="hidden @min-[900px]/transfer:inline-flex shrink-0 items-center gap-0.5 self-start rounded-rail-item bg-(--glimmer-seg) p-0.5 sm:self-auto"
                  >
                    <button
                      type="button"
                      aria-pressed={hostSort === "mtime"}
                      onClick={() => handleHostSortChange("mtime")}
                      className={cn(
                        "h-6 cursor-pointer rounded-composer-control px-2.5 text-xs leading-6 font-medium whitespace-nowrap transition-colors duration-120 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                        hostSort === "mtime"
                          ? "bg-(--glimmer-seg-on) text-foreground"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {t("Sort latest")}
                    </button>
                    <button
                      type="button"
                      aria-pressed={hostSort === "name"}
                      onClick={() => handleHostSortChange("name")}
                      className={cn(
                        "h-6 cursor-pointer rounded-composer-control px-2.5 text-xs leading-6 font-medium whitespace-nowrap transition-colors duration-120 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                        hostSort === "name"
                          ? "bg-(--glimmer-seg-on) text-foreground"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {t("Sort name")}
                    </button>
                  </div>
                </div>

                {/* Isolated active transfer queue bar */}
                <HostTransferActivitySection environmentId={effectiveEnvironmentId} />

                {hostListError ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-(--glimmer-line) pb-2.5 text-xs text-(--glimmer-bad)">
                    <span className="min-w-0 flex-1 break-words">{hostListError}</span>
                    {hostPath ? (
                      <Button
                        size="xs"
                        variant="ghost-muted"
                        onClick={() => void loadHostDirectory(hostPath, hostSearchQuery, hostSort)}
                      >
                        {t("Retry")}
                      </Button>
                    ) : null}
                  </div>
                ) : null}

                {hostSort === "mtime" && hostEffectiveSort === "name" ? (
                  <p className="text-xs text-muted-foreground">{t("Host name sort fallback")}</p>
                ) : null}

                {hostSearchTruncated && hostSearchQuery ? (
                  <p className="text-xs text-muted-foreground">
                    {t("Recursive search truncated", { scanned: hostSearchScannedCount })}
                  </p>
                ) : null}

                {/* Frameless 34px table */}
                {hostListLoading && hostEntries.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-2 py-14 text-muted-foreground">
                    <Spinner size="md" tone="muted" />
                    <p className="text-xs">{t("Host list loading")}</p>
                  </div>
                ) : !hostListError && hostEntries.length === 0 && hostPath ? (
                  <div className="flex flex-col items-center justify-center gap-2 py-14 text-center">
                    <FolderOpenIcon aria-hidden className="size-6 text-muted-foreground/65" />
                    <p className="text-sm font-medium text-foreground">
                      {hostSearchQuery ? t("Host empty search") : t("Host empty folder")}
                    </p>
                  </div>
                ) : hostEntries.length > 0 ? (
                  <div>
                    <HostFsEntriesTable
                      environmentId={effectiveEnvironmentId}
                      entries={visibleHostEntries}
                      nowMs={nowMs}
                      locale={locale}
                      folderLabel={t("Folder label")}
                      previewLabel={t("Preview")}
                      sendToChatLabel={t("Insert into composer")}
                      renameLabel={t("Rename")}
                      downloadLabel={t("Download")}
                      scrollElementRef={hostScrollRef}
                      onOpenDirectory={navigateHostDirectory}
                      onPreviewFile={setHostPreviewEntry}
                      onSendToComposer={handleSendHostEntryToComposer}
                      onRenameEntry={handleOpenRenameDialog}
                      onDownloadFile={handleDownloadHostEntry}
                    />
                    <IncrementalLoadFooter
                      locale={locale}
                      shownCount={visibleHostEntries.length}
                      totalCount={hostEntries.length}
                      stepSize={HOST_ENTRIES_LOAD_STEP}
                      enabled={hostPaneVisible}
                      scrollRootRef={hostScrollRef}
                      onLoadMore={handleLoadMoreHostEntries}
                      onShowAll={handleShowAllHostEntries}
                    />
                  </div>
                ) : null}
                {hostNextCursor &&
                visibleHostEntries.length === hostEntries.length &&
                !hostListError ? (
                  <div className="flex justify-center py-2">
                    <Button
                      size="xs"
                      variant="ghost-muted"
                      disabled={hostListLoading}
                      onClick={() =>
                        void loadHostDirectory(
                          hostPath,
                          hostSearchQuery,
                          hostSort,
                          false,
                          hostNextCursor,
                        )
                      }
                    >
                      {t("Host load next page")}
                    </Button>
                  </div>
                ) : null}
              </div>

              {draggingZone === "host-fs" ? (
                <div className="pointer-events-none absolute inset-3 z-20 flex items-center justify-center rounded-2xl border border-(--glimmer-lamp) bg-background/92">
                  <div className="text-center">
                    <p className="text-sm font-semibold text-foreground">{t("Host drop title")}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {t("Host drop subtitle", { folder: activeFolderDisplayName })}
                    </p>
                  </div>
                </div>
              ) : null}
            </section>

            <FileTransferDropboxPane
              dropboxScrollRef={dropboxScrollRef}
              handleZoneDragEnter={handleZoneDragEnter}
              handleZoneDragOver={handleZoneDragOver}
              handleZoneDragLeave={handleZoneDragLeave}
              handleZoneDrop={handleZoneDrop}
              dropboxPaneVisible={showDropbox}
              t={t}
              locale={locale}
              fileInputId={fileInputId}
              fileInputRef={fileInputRef}
              enqueueFiles={enqueueFiles}
              draggingZone={draggingZone}
              maxLimitLabel={maxLimitLabel}
              textInputRef={textInputRef}
              textDraft={textDraft}
              setTextDraft={setTextDraft}
              handleTextKeyDown={handleTextKeyDown}
              sendingText={sendingText}
              handleSendText={handleSendText}
              effectiveEnvironmentId={effectiveEnvironmentId}
              loadError={loadError}
              fetchItems={fetchItems}
              items={items}
              retentionDays={retentionDays}
              clearingScope={clearingScope}
              handleClearScope={handleClearScope}
              setClearAllDialogOpen={setClearAllDialogOpen}
              loading={loading}
              visibleDropboxItems={visibleDropboxItems}
              loadedTextById={loadedTextById}
              loadingTextIds={loadingTextIds}
              expandedTextIds={expandedTextIds}
              nowMs={nowMs}
              busyItemIds={busyItemIds}
              copiedId={copiedId}
              setImagePreview={setImagePreview}
              toggleExpandText={toggleExpandText}
              handleInsertItemIntoComposer={handleInsertItemIntoComposer}
              handleCopyTextItem={handleCopyTextItem}
              handleDownloadItem={handleDownloadItem}
              handleRevealItem={handleRevealItem}
              handleDeleteItem={handleDeleteItem}
              handleLoadMoreDropboxItems={handleLoadMoreDropboxItems}
              handleShowAllDropboxItems={handleShowAllDropboxItems}
            />
          </div>

          {/* Image preview dialog */}
          <FileTransferHostDialogs
            keepAliveHidden={keepAliveHidden}
            imagePreview={imagePreview}
            effectiveEnvironmentId={effectiveEnvironmentId}
            busyItemIds={busyItemIds}
            setImagePreview={setImagePreview}
            handleDownloadItem={handleDownloadItem}
            handleRevealItem={handleRevealItem}
            hostPreviewEntry={hostPreviewEntry}
            setHostPreviewEntry={setHostPreviewEntry}
            handleSendHostEntryToComposer={handleSendHostEntryToComposer}
            handleDownloadHostEntry={handleDownloadHostEntry}
            notify={notify}
            t={t}
            mkdirDialogOpen={mkdirDialogOpen}
            mkdirSubmitting={mkdirSubmitting}
            setMkdirDialogOpen={setMkdirDialogOpen}
            activeFolderDisplayName={activeFolderDisplayName}
            mkdirNameDraft={mkdirNameDraft}
            setMkdirNameDraft={setMkdirNameDraft}
            handleCreateFolderSubmit={handleCreateFolderSubmit}
            renameTarget={renameTarget}
            renameSubmitting={renameSubmitting}
            setRenameTarget={setRenameTarget}
            renameDraft={renameDraft}
            setRenameDraft={setRenameDraft}
            handleRenameSubmit={handleRenameSubmit}
            clearAllDialogOpen={clearAllDialogOpen}
            setClearAllDialogOpen={setClearAllDialogOpen}
            clearingScope={clearingScope}
            handleClearScope={handleClearScope}
          />
        </div>
      </div>
    </SidebarInset>
  );
}
