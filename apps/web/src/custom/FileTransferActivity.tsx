import type { EnvironmentId } from "@t3tools/contracts";
import { CircleAlertIcon } from "lucide-react";
import { Button } from "../components/ui/button";
import { cn } from "../lib/utils";
import { formatFileTransferBytes } from "./fileTransferClient";
import { useFileTransferText } from "./i18n/fileTransferText";
import {
  useWebFileTransferSnapshot,
  cancelOrDismissWebHostUpload,
  cancelWebHostDownload,
  dismissWebHostDownloadError,
  cancelOrDismissWebDropboxUpload,
  retryWebDropboxUpload,
  retryWebHostUpload,
} from "./webFileTransferManager";
import { formatDownloadErrorTitle } from "./fileTransferPagePresentation";

function ActiveTransferBar({
  label,
  fileName,
  detail,
  percent,
  bytesPerSecond,
  isError,
  actionLabel,
  onAction,
  secondaryActionLabel,
  onSecondaryAction,
}: {
  readonly label?: string | undefined;
  readonly fileName: string;
  readonly detail: string;
  readonly bytesPerSecond?: number | undefined;
  readonly percent: number | null;
  readonly isError: boolean;
  readonly actionLabel: string;
  readonly onAction: () => void;
  readonly secondaryActionLabel?: string | undefined;
  readonly onSecondaryAction?: (() => void) | undefined;
}) {
  return (
    <div className="grid grid-cols-[14px_minmax(0,1fr)_auto] items-center gap-x-2 py-2 text-xs leading-4 tabular-nums">
      <span aria-hidden className="inline-grid h-[18px] w-[14px] place-items-center">
        {isError ? (
          <CircleAlertIcon className="size-3.5 text-(--glimmer-bad)" />
        ) : (
          <span className="glimmer-lamp" />
        )}
      </span>

      <div className="min-w-0 truncate text-muted-foreground">
        {label ? <span className="mr-1.5">{label}</span> : null}
        <code className="font-medium text-foreground">{fileName}</code>
      </div>

      <div className="flex min-w-0 items-center justify-end gap-2">
        <span
          className={cn(
            "text-xs font-medium break-words tabular-nums",
            isError ? "text-(--glimmer-bad)" : "text-foreground",
          )}
        >
          {!isError && bytesPerSecond ? (
            <span className="me-2 text-muted-foreground">
              {formatFileTransferBytes(bytesPerSecond)}/s
            </span>
          ) : null}
          {detail}
        </span>
        {secondaryActionLabel && onSecondaryAction ? (
          <Button variant="ghost-muted" size="xs" onClick={onSecondaryAction}>
            {secondaryActionLabel}
          </Button>
        ) : null}
        <Button variant="ghost-muted" size="xs" onClick={onAction}>
          {actionLabel}
        </Button>
      </div>

      {!isError && percent !== null ? (
        <div
          role="progressbar"
          aria-label={fileName}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="col-span-2 col-start-2 mt-1.5 h-[3px] w-full overflow-hidden rounded-full bg-foreground/10"
        >
          <div
            className="h-full rounded-full bg-(--glimmer-accent)"
            style={{ width: `${Math.max(0, Math.min(100, percent))}%` }}
          />
        </div>
      ) : null}
    </div>
  );
}

export function HostTransferActivitySection({
  environmentId,
}: {
  environmentId: EnvironmentId | null;
}) {
  const { locale, t } = useFileTransferText();
  const snapshot = useWebFileTransferSnapshot();
  const matchesHost = (task: { environmentId?: EnvironmentId | null | undefined }) =>
    (task.environmentId ?? null) === environmentId;
  const hostUploads = snapshot.hostUploads.filter(matchesHost);
  const activeHostDownloads = snapshot.activeHostDownloads.filter(
    (download) => matchesHost(download) && download.hasStreamProgress,
  );
  const hostDownloadErrors = snapshot.hostDownloadErrors.filter(matchesHost);

  if (
    hostUploads.length === 0 &&
    activeHostDownloads.length === 0 &&
    hostDownloadErrors.length === 0
  ) {
    return null;
  }

  return (
    <section className="space-y-1 border-b border-border pb-2.5">
      {hostUploads.map((task) => {
        const isError = task.status === "error";
        const detail = isError
          ? (task.error ?? t("Upload failed"))
          : task.status === "queued"
            ? `${t("Upload queued")} · ${formatFileTransferBytes(task.sizeBytes)}`
            : `${task.percent}%`;
        return (
          <ActiveTransferBar
            key={task.id}
            label={t("Host upload queue heading", { count: hostUploads.length })}
            fileName={task.fileName}
            detail={detail}
            percent={task.status === "uploading" ? task.percent : null}
            bytesPerSecond={task.bytesPerSecond}
            isError={isError}
            secondaryActionLabel={isError ? t("Retry") : undefined}
            onSecondaryAction={isError ? () => void retryWebHostUpload(task.id) : undefined}
            actionLabel={isError ? t("Dismiss upload") : t("Cancel upload")}
            onAction={() => cancelOrDismissWebHostUpload(task.id)}
          />
        );
      })}

      {activeHostDownloads.map((download) => (
        <ActiveTransferBar
          key={download.id}
          label={t("Host downloading")}
          fileName={download.name}
          detail={
            download.progress.percent !== null
              ? `${download.progress.percent}%`
              : formatFileTransferBytes(download.progress.loaded)
          }
          percent={download.progress.percent}
          bytesPerSecond={download.bytesPerSecond}
          isError={false}
          actionLabel={t("Cancel download")}
          onAction={() => cancelWebHostDownload(download.id)}
        />
      ))}

      {hostDownloadErrors.map((downloadError) => (
        <ActiveTransferBar
          key={downloadError.id}
          fileName={formatDownloadErrorTitle(locale, downloadError.name)}
          detail={downloadError.error}
          percent={null}
          isError
          actionLabel={t("Dismiss upload")}
          onAction={() => dismissWebHostDownloadError(downloadError.id)}
        />
      ))}
    </section>
  );
}

export function DropboxUploadQueueSection({
  environmentId,
}: {
  environmentId: EnvironmentId | null;
}) {
  const { t } = useFileTransferText();
  const dropboxUploads = useWebFileTransferSnapshot().dropboxUploads.filter(
    (task) => (task.environmentId ?? null) === environmentId,
  );

  if (dropboxUploads.length === 0) {
    return null;
  }

  return (
    <section className="space-y-1 border-b border-border pb-2.5">
      {dropboxUploads.map((task) => {
        const isError = task.status === "error";
        const detail = isError
          ? (task.error ?? t("Upload failed"))
          : task.status === "queued"
            ? `${t("Upload queued")} · ${formatFileTransferBytes(task.sizeBytes)}`
            : `${task.percent}%`;
        return (
          <ActiveTransferBar
            key={task.id}
            label={t("Upload queue heading", { count: dropboxUploads.length })}
            fileName={task.fileName}
            detail={detail}
            percent={task.status === "uploading" ? task.percent : null}
            bytesPerSecond={task.bytesPerSecond}
            isError={isError}
            secondaryActionLabel={isError ? t("Retry") : undefined}
            onSecondaryAction={isError ? () => void retryWebDropboxUpload(task.id) : undefined}
            actionLabel={isError ? t("Dismiss upload") : t("Cancel upload")}
            onAction={() => cancelOrDismissWebDropboxUpload(task.id)}
          />
        );
      })}
    </section>
  );
}
