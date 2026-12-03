import type { EnvironmentId } from "@t3tools/contracts";
import {
  FileImageIcon,
  FolderOpenIcon,
  DownloadIcon,
  CheckIcon,
  CopyIcon,
  SendIcon,
} from "lucide-react";
import { useState, useEffect } from "react";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "../components/ui/dialog";
import { Spinner } from "../components/ui/spinner";
import { isElectron } from "../env";
import { writeTextToClipboard } from "../hooks/useCopyToClipboard";
import {
  type FileTransferItem,
  resolveFileTransferImageSrc,
  formatFileTransferBytes,
  type HostFsEntry,
  type HostFsTextPreviewPayload,
  previewHostFsText,
} from "./fileTransferClient";
import { useFileTransferText } from "./i18n/fileTransferText";
import { type ImagePreviewState, COPIED_BADGE_DURATION_MS } from "./fileTransferPagePresentation";

export function FileTransferImageThumb({
  item,
  environmentId,
  ariaLabel,
  onPreview,
}: {
  readonly item: FileTransferItem;
  readonly environmentId: EnvironmentId | null;
  readonly ariaLabel: string;
  readonly onPreview: (item: FileTransferItem, src: string | null) => void;
}) {
  const [thumbState, setThumbState] = useState<{
    readonly id: string;
    readonly src: string | null;
    readonly failed: boolean;
  }>({ id: "", src: null, failed: false });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Loads authenticated image thumbnail Blob URL and revokes it on unmount or item change.
  useEffect(() => {
    const controller = new AbortController();
    let revokeCurrent: (() => void) | null = null;

    void resolveFileTransferImageSrc(item.id, {
      ...(environmentId ? { environmentId } : {}),
      signal: controller.signal,
    }).then((result) => {
      if (controller.signal.aborted) {
        if (result.ok) {
          result.revoke?.();
        }
        return;
      }
      if (result.ok) {
        revokeCurrent = result.revoke;
        setThumbState({ id: item.id, src: result.src, failed: false });
      } else {
        setThumbState({ id: item.id, src: null, failed: true });
      }
    });

    return () => {
      controller.abort();
      revokeCurrent?.();
      revokeCurrent = null;
    };
  }, [item.id, environmentId]);

  const currentSrc = thumbState.id === item.id ? thumbState.src : null;
  const failed = thumbState.id === item.id && thumbState.failed;

  return (
    <button
      type="button"
      aria-label={ariaLabel}
      onClick={() => onPreview(item, currentSrc)}
      className="group relative flex size-8 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-lg bg-(--glimmer-seg) outline-none transition-colors hover:bg-(--glimmer-seg-on) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      {currentSrc ? (
        <img
          src={currentSrc}
          alt={item.name}
          loading="lazy"
          className="size-full object-cover transition-transform duration-150 group-hover:scale-105"
        />
      ) : failed ? (
        <FileImageIcon aria-hidden className="size-4 text-muted-foreground" />
      ) : (
        <Spinner size="xs" tone="muted" />
      )}
    </button>
  );
}

export function FileTransferImagePreviewDialog({
  preview,
  environmentId,
  onClose,
  onDownload,
  onReveal,
  downloading,
}: {
  readonly preview: ImagePreviewState | null;
  readonly environmentId: EnvironmentId | null;
  readonly onClose: () => void;
  readonly onDownload: (item: FileTransferItem) => void;
  readonly onReveal: (item: FileTransferItem) => void;
  readonly downloading: boolean;
}) {
  const { t } = useFileTransferText();
  const [loaded, setLoaded] = useState<{
    readonly id: string;
    readonly src: string | null;
    readonly failed: boolean;
  }>({ id: "", src: null, failed: false });

  const itemId = preview?.item.id ?? null;
  const initialSrc = preview?.initialSrc ?? null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Loads full-resolution preview image when not already provided by the thumbnail and revokes Blob URL on close.
  useEffect(() => {
    if (!itemId || initialSrc) {
      return;
    }
    const controller = new AbortController();
    let revokeCurrent: (() => void) | null = null;

    void resolveFileTransferImageSrc(itemId, {
      ...(environmentId ? { environmentId } : {}),
      signal: controller.signal,
    }).then((result) => {
      if (controller.signal.aborted) {
        if (result.ok) {
          result.revoke?.();
        }
        return;
      }
      if (result.ok) {
        revokeCurrent = result.revoke;
        setLoaded({ id: itemId, src: result.src, failed: false });
      } else {
        setLoaded({ id: itemId, src: null, failed: true });
      }
    });

    return () => {
      controller.abort();
      revokeCurrent?.();
      revokeCurrent = null;
    };
  }, [itemId, initialSrc, environmentId]);

  const activeItem = preview?.item ?? null;
  const displaySrc = initialSrc ?? (activeItem && loaded.id === activeItem.id ? loaded.src : null);
  const loadFailed = Boolean(
    activeItem && !initialSrc && loaded.id === activeItem.id && loaded.failed,
  );

  return (
    <Dialog
      open={preview !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{activeItem?.name ?? ""}</DialogTitle>
          {activeItem ? (
            <DialogDescription>{formatFileTransferBytes(activeItem.sizeBytes)}</DialogDescription>
          ) : null}
        </DialogHeader>
        <div className="flex min-h-48 items-center justify-center overflow-hidden px-6 pb-4">
          {displaySrc ? (
            <img
              src={displaySrc}
              alt={activeItem?.name ?? ""}
              className="max-h-96 w-auto max-w-full rounded-lg border border-border/60 object-contain"
            />
          ) : loadFailed ? (
            <p className="text-sm text-muted-foreground">{t("Preview image unavailable")}</p>
          ) : (
            <Spinner size="md" tone="muted" />
          )}
        </div>
        {activeItem ? (
          <DialogFooter>
            {isElectron ? (
              <Button variant="outline" size="sm" onClick={() => onReveal(activeItem)}>
                <FolderOpenIcon aria-hidden />
                <span>{t("Open folder")}</span>
              </Button>
            ) : null}
            <Button size="sm" disabled={downloading} onClick={() => onDownload(activeItem)}>
              {downloading ? <Spinner size="xs" /> : <DownloadIcon aria-hidden />}
              <span>{t("Download")}</span>
            </Button>
          </DialogFooter>
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

export function HostFsTextPreviewDialog({
  entry,
  environmentId,
  onClose,
  onSendToComposer,
  onDownload,
  onCopyFailed,
}: {
  readonly entry: HostFsEntry | null;
  readonly environmentId: EnvironmentId | null;
  readonly onClose: () => void;
  readonly onSendToComposer: (target: HostFsEntry) => void;
  readonly onDownload: (target: HostFsEntry) => void;
  readonly onCopyFailed: () => void;
}) {
  const { t } = useFileTransferText();
  const [state, setState] = useState<{
    readonly path: string;
    readonly data: HostFsTextPreviewPayload | null;
    readonly error: string | null;
  }>({ path: "", data: null, error: null });
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  const targetPath = entry?.path ?? null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Fetches bounded read-only text preview for the selected host file and aborts on close or file switch.
  useEffect(() => {
    if (!targetPath) return;
    const controller = new AbortController();

    void previewHostFsText({
      path: targetPath,
      ...(environmentId ? { environmentId } : {}),
      signal: controller.signal,
    }).then((result) => {
      if (controller.signal.aborted) return;
      if (result.ok) {
        setState({ path: targetPath, data: result.data, error: null });
      } else if (!result.aborted) {
        setState({ path: targetPath, data: null, error: result.error });
      }
    });

    return () => {
      controller.abort();
    };
  }, [targetPath, environmentId]);

  const currentData = entry && state.path === entry.path ? state.data : null;
  const currentError = entry && state.path === entry.path ? state.error : null;
  const isLoading = Boolean(entry && state.path !== entry.path);
  const copied = Boolean(entry && copiedPath === entry.path);

  const handleCopyContent = async () => {
    if (!currentData || !entry) return;
    const ok = await writeTextToClipboard(currentData.content).catch(() => false);
    if (!ok) {
      onCopyFailed();
      return;
    }
    const activePath = entry.path;
    setCopiedPath(activePath);
    window.setTimeout(() => {
      setCopiedPath((prev) => (prev === activePath ? null : prev));
    }, COPIED_BADGE_DURATION_MS);
  };

  return (
    <Dialog
      open={entry !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{entry?.name ?? ""}</DialogTitle>
          {entry ? (
            <DialogDescription>
              <span className="block truncate font-mono text-xs">
                {`${entry.path} · ${formatFileTransferBytes(currentData?.sizeBytes ?? entry.size)}${currentData?.mimeType ? ` · ${currentData.mimeType}` : ""}`}
              </span>
            </DialogDescription>
          ) : null}
        </DialogHeader>
        <div className="space-y-2 px-6 pb-4">
          {isLoading ? (
            <div className="flex min-h-48 flex-col items-center justify-center gap-2 text-muted-foreground">
              <Spinner size="md" tone="muted" />
              <p className="text-xs">{t("Preview loading")}</p>
            </div>
          ) : currentError ? (
            <div className="flex min-h-40 items-center justify-center rounded-lg border border-(--glimmer-line) bg-muted/30 p-4 text-center text-xs text-(--glimmer-bad)">
              {currentError}
            </div>
          ) : currentData ? (
            <>
              {currentData.truncated ? (
                <div className="rounded-md border border-warning/35 bg-warning/10 px-3 py-1.5 text-xs text-warning-foreground">
                  {t("Preview truncated notice", {
                    size: formatFileTransferBytes(currentData.sizeBytes),
                  })}
                </div>
              ) : null}
              {currentData.content.length === 0 ? (
                <div className="flex min-h-32 items-center justify-center rounded-lg border border-(--glimmer-line) bg-muted/30 p-4 text-xs text-muted-foreground">
                  {t("Preview empty file")}
                </div>
              ) : (
                <pre
                  data-slot="host-fs-text-preview"
                  className="max-h-[55vh] overflow-auto rounded-lg border border-(--glimmer-line) bg-muted/35 p-3 font-mono text-xs leading-5 whitespace-pre-wrap break-words text-foreground select-text"
                >
                  {currentData.content}
                </pre>
              )}
            </>
          ) : null}
        </div>
        {entry ? (
          <DialogFooter>
            {currentData ? (
              <Button variant="outline" size="sm" onClick={() => void handleCopyContent()}>
                {copied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
                <span>{copied ? t("Copied") : t("Copy text")}</span>
              </Button>
            ) : null}
            <Button variant="outline" size="sm" onClick={() => onSendToComposer(entry)}>
              <SendIcon aria-hidden />
              <span>{t("Insert into composer")}</span>
            </Button>
            <Button size="sm" onClick={() => onDownload(entry)}>
              <DownloadIcon aria-hidden />
              <span>{t("Download")}</span>
            </Button>
          </DialogFooter>
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}
