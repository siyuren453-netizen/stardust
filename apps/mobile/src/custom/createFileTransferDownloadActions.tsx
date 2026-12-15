/* oxlint-disable t3code/no-untranslated-copy -- preserves the mobile downloaded-file actions’ Chinese copy */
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
        if (error.includes("不存在")) void refreshDownloadedFilesNow();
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
    const executeDelete = async () => {
      setDeletingDownloadId(file.id);
      const result = await deleteDownloadedMobileFile(file);
      setDeletingDownloadId(null);
      setPreviewImage((current) => (current?.id === file.id ? null : current));
      if (result.failed) {
        showFeedback({ tone: "danger", message: `删除「${file.name}」失败，请稍后重试。` });
        return;
      }
      if (!result.deleted) {
        await refreshDownloadedFilesNow();
        showFeedback({ tone: "default", message: `「${file.name}」已不在本地，已刷新列表。` });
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
        message: `已删除「${file.name}」，释放 ${formatFileTransferSize(result.freedBytes)}。`,
      });
    };
    void executeDelete();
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
              ? `已清空 ${result.deletedCount} 个文件，另有 ${result.failedCount} 个删除失败。`
              : `清空失败，${result.failedCount} 个文件未能删除，请重试。`,
        });
        return;
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showFeedback({
        tone: "default",
        message:
          result.deletedCount > 0
            ? `已清空 ${result.deletedCount} 个文件，释放 ${formatFileTransferSize(result.freedBytes)}。`
            : "本地已下载目录已清理干净。",
      });
    };

    Dialog.alert(
      "清空全部已下载文件",
      `确定要删除本机保存的全部 ${fileCount} 个文件吗？将释放 ${totalSizeLabel} 空间，此操作不可撤销。`,
      [
        { text: "取消", style: "cancel" },
        {
          text: "清空全部",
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
