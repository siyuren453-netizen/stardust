import { FileTransferImagePreviewDialog, HostFsTextPreviewDialog } from "./FileTransferPreviews";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Button } from "../components/ui/button";
import {
  AlertDialog,
  AlertDialogPopup,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogClose,
} from "../components/ui/alert-dialog";
import type { FileTransferHostViewProps } from "./FileTransferHostView";

export function FileTransferHostDialogs({
  keepAliveHidden,
  imagePreview,
  effectiveEnvironmentId,
  busyItemIds,
  setImagePreview,
  handleDownloadItem,
  handleRevealItem,
  hostPreviewEntry,
  setHostPreviewEntry,
  handleSendHostEntryToComposer,
  handleDownloadHostEntry,
  notify,
  t,
  mkdirDialogOpen,
  mkdirSubmitting,
  setMkdirDialogOpen,
  activeFolderDisplayName,
  mkdirNameDraft,
  setMkdirNameDraft,
  handleCreateFolderSubmit,
  renameTarget,
  renameSubmitting,
  setRenameTarget,
  renameDraft,
  setRenameDraft,
  handleRenameSubmit,
  clearAllDialogOpen,
  setClearAllDialogOpen,
  clearingScope,
  handleClearScope,
}: Pick<
  FileTransferHostViewProps,
  | "keepAliveHidden"
  | "imagePreview"
  | "effectiveEnvironmentId"
  | "busyItemIds"
  | "setImagePreview"
  | "handleDownloadItem"
  | "handleRevealItem"
  | "hostPreviewEntry"
  | "setHostPreviewEntry"
  | "handleSendHostEntryToComposer"
  | "handleDownloadHostEntry"
  | "notify"
  | "t"
  | "mkdirDialogOpen"
  | "mkdirSubmitting"
  | "setMkdirDialogOpen"
  | "activeFolderDisplayName"
  | "mkdirNameDraft"
  | "setMkdirNameDraft"
  | "handleCreateFolderSubmit"
  | "renameTarget"
  | "renameSubmitting"
  | "setRenameTarget"
  | "renameDraft"
  | "setRenameDraft"
  | "handleRenameSubmit"
  | "clearAllDialogOpen"
  | "setClearAllDialogOpen"
  | "clearingScope"
  | "handleClearScope"
>) {
  return (
    <>
      <FileTransferImagePreviewDialog
        preview={keepAliveHidden ? null : imagePreview}
        environmentId={effectiveEnvironmentId}
        downloading={imagePreview !== null && busyItemIds.has(imagePreview.item.id)}
        onClose={() => setImagePreview(null)}
        onDownload={(item) => void handleDownloadItem(item)}
        onReveal={(item) => void handleRevealItem(item)}
      />

      {/* Host file read-only text/code/log preview dialog */}
      <HostFsTextPreviewDialog
        entry={keepAliveHidden ? null : hostPreviewEntry}
        environmentId={effectiveEnvironmentId}
        onClose={() => setHostPreviewEntry(null)}
        onSendToComposer={handleSendHostEntryToComposer}
        onDownload={handleDownloadHostEntry}
        onCopyFailed={() => notify({ type: "error", title: t("Copy failed") })}
      />

      {/* New folder dialog */}
      <Dialog
        open={mkdirDialogOpen && !keepAliveHidden}
        onOpenChange={(open) => {
          if (!open && !mkdirSubmitting) {
            setMkdirDialogOpen(false);
          }
        }}
      >
        <DialogPopup className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t("New folder dialog title")}</DialogTitle>
            <DialogDescription>
              {t("New folder dialog description", { folder: activeFolderDisplayName })}
            </DialogDescription>
          </DialogHeader>
          <div className="px-6 pb-4">
            <Input
              value={mkdirNameDraft}
              autoFocus
              placeholder={t("New folder placeholder")}
              aria-label={t("New folder")}
              onChange={(event) => setMkdirNameDraft(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void handleCreateFolderSubmit();
                }
              }}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              disabled={mkdirSubmitting}
              onClick={() => setMkdirDialogOpen(false)}
            >
              {t("Cancel")}
            </Button>
            <Button
              size="sm"
              disabled={mkdirSubmitting || mkdirNameDraft.trim().length === 0}
              onClick={() => void handleCreateFolderSubmit()}
            >
              {mkdirSubmitting ? t("Creating...") : t("Create")}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>

      {/* Rename dialog */}
      <Dialog
        open={renameTarget !== null && !keepAliveHidden}
        onOpenChange={(open) => {
          if (!open && !renameSubmitting) {
            setRenameTarget(null);
          }
        }}
      >
        <DialogPopup className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t("Rename dialog title")}</DialogTitle>
            {renameTarget ? (
              <DialogDescription>
                {t("Rename dialog description", { name: renameTarget.name })}
              </DialogDescription>
            ) : null}
          </DialogHeader>
          <div className="px-6 pb-4">
            <Input
              value={renameDraft}
              autoFocus
              placeholder={t("Rename placeholder")}
              aria-label={t("Rename")}
              onChange={(event) => setRenameDraft(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void handleRenameSubmit();
                }
              }}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              disabled={renameSubmitting}
              onClick={() => setRenameTarget(null)}
            >
              {t("Cancel")}
            </Button>
            <Button
              size="sm"
              disabled={renameSubmitting || renameDraft.trim().length === 0}
              onClick={() => void handleRenameSubmit()}
            >
              {renameSubmitting ? t("Saving...") : t("Save")}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>

      {/* Clear all confirmation dialog */}
      <AlertDialog
        open={clearAllDialogOpen && !keepAliveHidden}
        onOpenChange={setClearAllDialogOpen}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Clear all dialog title")}</AlertDialogTitle>
            <AlertDialogDescription>{t("Clear all dialog description")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" size="sm" />}>
              {t("Cancel")}
            </AlertDialogClose>
            <Button
              variant="destructive"
              size="sm"
              disabled={clearingScope === "all"}
              onClick={() => void handleClearScope("all")}
            >
              {clearingScope === "all" ? t("Clearing...") : t("Confirm clear all")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
