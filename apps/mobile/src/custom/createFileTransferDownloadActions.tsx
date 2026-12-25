import { msg } from "gt-react-native";
import { m } from "../i18n/messages";
import {
  type DownloadedMobileFile,
  inferDownloadedFileMimeType,
  deleteDownloadedMobileFile,
  computeDownloadedFilesTotalBytes,
  clearAllDownloadedMobileFiles,
} from "./downloadedFiles";
import * as Haptics from "expo-haptics";
import {
  openOrShareTransferLocalFileAsync,
  shareTransferLocalFileAsync,
} from "./fileTransferScreenPlatform";
import { formatFileTransferSize } from "./fileTransfer";
import * as Dialog from "../components/ui/Dialog";
import type { useFileTransferScreenData } from "./useFileTransferScreenData";
import type { StatusBanner } from "./fileTransferScreenPresentation";

export function createFileTransferDownloadActions({
  openingDownloadRef,
  clearingDownloads,
  setFeedback,
  setOpeningDownloadId,
  deletingDownloadId,
  setDeletingDownloadId,
  setPreviewImage,
  setDownloadedFiles,
  setDownloadedTotalBytes,
  downloadedFiles,
  downloadedTotalBytes,
  setClearingDownloads,
  setDownloadSearchDraft,
  setDownloadCategory,
  showFeedback,
  refreshDownloadedFilesNow,
}: Pick<
  ReturnType<typeof useFileTransferScreenData>,
  | "openingDownloadRef"
  | "clearingDownloads"
  | "setFeedback"
  | "setOpeningDownloadId"
  | "deletingDownloadId"
  | "setDeletingDownloadId"
  | "setPreviewImage"
  | "setDownloadedFiles"
  | "setDownloadedTotalBytes"
  | "downloadedFiles"
  | "downloadedTotalBytes"
  | "setClearingDownloads"
  | "setDownloadSearchDraft"
  | "setDownloadCategory"
> & {
  showFeedback: (next: StatusBanner) => void;
  refreshDownloadedFilesNow: () => Promise<void>;
}) {
  const openDownloadedFile = async (
    file: DownloadedMobileFile,
    open: () => Promise<string | null>,
  ) => {
    if (openingDownloadRef.current || deletingDownloadId !== null || clearingDownloads) return;
    openingDownloadRef.current = true;
    setOpeningDownloadId(file.id);
    try {
      void Haptics.selectionAsync();
      setFeedback(null);
      const error = await open();
      if (error) {
        showFeedback({ tone: "danger", message: error });
        if (error.includes("不存在") || /not found|no longer exists/iu.test(error)) {
          void refreshDownloadedFilesNow();
        }
      }
    } finally {
      openingDownloadRef.current = false;
      setOpeningDownloadId(null);
    }
  };

  const handleOpenDownloadedFile = (file: DownloadedMobileFile) =>
    openDownloadedFile(file, () =>
      openOrShareTransferLocalFileAsync({
        localUri: file.localUri,
        fileName: file.fileName,
        mimeType: file.mimeType,
        dialogTitle: file.name,
      }),
    );

  const handleShareDownloadedFile = (file: DownloadedMobileFile) =>
    openDownloadedFile(file, () =>
      shareTransferLocalFileAsync({
        localUri: file.localUri,
        mimeType: file.mimeType || inferDownloadedFileMimeType(file.fileName),
        dialogTitle: file.name,
      }),
    );

  const handleDeleteDownloadedFile = (file: DownloadedMobileFile) => {
    if (openingDownloadRef.current || deletingDownloadId !== null || clearingDownloads) return;
    void Haptics.selectionAsync();
    Dialog.confirm({
      title: m(msg("Delete “{name}”?", { name: file.name })),
      message: m(msg("This deletes the downloaded file from this device.")),
      confirmText: m(msg("Delete")),
      cancelText: m(msg("Cancel")),
      destructive: true,
      onConfirm: () => {
        void (async () => {
          setDeletingDownloadId(file.id);
          const result = await deleteDownloadedMobileFile(file);
          setDeletingDownloadId(null);
          setPreviewImage((current) => (current?.id === file.id ? null : current));
          if (result.failed) {
            showFeedback({
              tone: "danger",
              message: m(msg("Could not delete “{name}”. Try again.", { name: file.name })),
            });
            return;
          }
          if (!result.deleted) {
            await refreshDownloadedFilesNow();
            showFeedback({
              tone: "default",
              message: m(
                msg("“{name}” is no longer on this device. List refreshed.", { name: file.name }),
              ),
            });
            return;
          }
          setDownloadedFiles((prev) => {
            const next = prev.filter((item) => item.id !== file.id);
            setDownloadedTotalBytes(computeDownloadedFilesTotalBytes(next));
            return next;
          });
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          showFeedback({
            tone: "default",
            message: m(
              msg("Deleted “{name}” and freed {size}.", {
                name: file.name,
                size: formatFileTransferSize(result.freedBytes),
              }),
            ),
          });
        })();
      },
    });
  };

  const handleClearAllDownloads = () => {
    if (
      openingDownloadRef.current ||
      clearingDownloads ||
      deletingDownloadId !== null ||
      downloadedFiles.length === 0
    )
      return;
    void Haptics.selectionAsync();
    const fileCount = downloadedFiles.length;
    const totalSizeLabel = formatFileTransferSize(downloadedTotalBytes);

    const executeClearAll = async () => {
      setClearingDownloads(true);
      const result = await clearAllDownloadedMobileFiles();
      setClearingDownloads(false);
      setPreviewImage(null);
      setDownloadSearchDraft("");
      setDownloadCategory("all");
      await refreshDownloadedFilesNow();
      if ((result.failedCount ?? 0) > 0) {
        showFeedback({
          tone: "danger",
          message:
            result.deletedCount > 0
              ? m(
                  msg("Cleared {deleted} files; {failed} could not be deleted.", {
                    deleted: result.deletedCount,
                    failed: result.failedCount ?? 0,
                  }),
                )
              : m(
                  msg("Could not delete {failed} files. Try again.", {
                    failed: result.failedCount ?? 0,
                  }),
                ),
        });
        return;
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showFeedback({
        tone: "default",
        message:
          result.deletedCount > 0
            ? m(
                msg(
                  "Cleared {count, plural, one {{count} file} other {{count} files}} and freed {size}.",
                  {
                    count: result.deletedCount,
                    size: formatFileTransferSize(result.freedBytes),
                  },
                ),
              )
            : m(msg("Local downloads folder is already clean.")),
      });
    };

    Dialog.alert(
      m(msg("Clear all downloaded files")),
      m(
        msg(
          "Delete all {count, plural, one {{count} file} other {{count} files}} saved on this device? This frees {size} and cannot be undone.",
          { count: fileCount, size: totalSizeLabel },
        ),
      ),
      [
        { text: m(msg("Cancel")), style: "cancel" },
        {
          text: m(msg("Clear all")),
          style: "destructive",
          onPress: () => {
            void executeClearAll();
          },
        },
      ],
      { cancelable: true },
    );
  };
  return {
    handleClearAllDownloads,
    handleOpenDownloadedFile,
    handleShareDownloadedFile,
    handleDeleteDownloadedFile,
  };
}
