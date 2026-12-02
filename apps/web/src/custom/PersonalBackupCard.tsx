import {
  CheckCircle2Icon,
  DownloadIcon,
  ShieldCheckIcon,
  Undo2Icon,
  UploadIcon,
  XCircleIcon,
} from "lucide-react";
import { useRef, useState, type ChangeEvent } from "react";

import { SettingsRow, SettingsSection } from "../components/settings/settingsLayout";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import {
  MODEL_EFFORT_MEMORY_STORAGE_KEY,
  applyConfigBackupImport,
  exportPersonalConfigBackup,
  previewConfigBackupImport,
  undoConfigBackupImport,
  type BackupConfigKey,
  type BackupImportPreview,
  type BackupKeyDiffStatus,
  type BackupUndoSnapshot,
} from "./configBackup";
import { useVialTranslateText, type VialTranslateCopyKey } from "./i18n/vialTranslateText";
import { ERGONOMICS_STORAGE_KEY } from "./ergonomicsPreferences";
import { GROUP_ROOMS_STORAGE_KEY, MASTER_ORCHESTRATOR_STORAGE_KEY } from "./orchestratorRooms";
import { PERSONAL_PREFERENCES_STORAGE_KEY } from "./personalPreferences";
import { PET_PREFERENCES_STORAGE_KEY } from "./pet/petPreferences";
import { SPLIT_WORKBENCH_STORAGE_KEY } from "./splitWorkbench";
import { THOUGHT_TRANSLATOR_CONFIG_STORAGE_KEY } from "./thoughtTranslator";
import { WORKSPACE_SPACES_STORAGE_KEY } from "./workspaceSpaces";

const CONFIG_KEY_LABELS: Record<BackupConfigKey, VialTranslateCopyKey> = {
  [PERSONAL_PREFERENCES_STORAGE_KEY]: "Config personal preferences",
  [PET_PREFERENCES_STORAGE_KEY]: "Config pixel pet",
  [MODEL_EFFORT_MEMORY_STORAGE_KEY]: "Config model effort memory",
  [THOUGHT_TRANSLATOR_CONFIG_STORAGE_KEY]: "Config thought translator",
  [SPLIT_WORKBENCH_STORAGE_KEY]: "Config split workbench",
  [MASTER_ORCHESTRATOR_STORAGE_KEY]: "Config master orchestrator",
  [GROUP_ROOMS_STORAGE_KEY]: "Config group rooms",
  [WORKSPACE_SPACES_STORAGE_KEY]: "Config workspace spaces",
  [ERGONOMICS_STORAGE_KEY]: "Config ergonomics",
};

const DIFF_STATUS_LABEL: Record<BackupKeyDiffStatus, VialTranslateCopyKey> = {
  added: "Status added",
  updated: "Status updated",
  unchanged: "Status unchanged",
};

const DIFF_STATUS_VARIANT: Record<BackupKeyDiffStatus, "success" | "warning" | "secondary"> = {
  added: "success",
  updated: "warning",
  unchanged: "secondary",
};

function triggerJsonFileDownload(filename: string, json: string): boolean {
  if (typeof document === "undefined" || typeof URL === "undefined") return false;
  try {
    const blob = new Blob([json], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    return true;
  } catch {
    return false;
  }
}

async function readSelectedTextFile(file: File): Promise<string | null> {
  try {
    return await file.text();
  } catch {
    return null;
  }
}

function buildBackupFilename(): string {
  const dateStamp = new Date().toISOString().slice(0, 10);
  return `stardust-custom-backup-${dateStamp}.json`;
}

export function PersonalBackupCard() {
  const { t } = useVialTranslateText();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [pendingPreview, setPendingPreview] = useState<BackupImportPreview | null>(null);
  const [lastUndoSnapshot, setLastUndoSnapshot] = useState<BackupUndoSnapshot | null>(null);
  const [restoreNotice, setRestoreNotice] = useState<string | null>(null);

  const handleExport = () => {
    setImportError(null);
    let exported;
    try {
      exported = exportPersonalConfigBackup();
      if (!triggerJsonFileDownload(buildBackupFilename(), exported.json)) {
        setExportNotice(t("Could not download the backup"));
        return;
      }
    } catch {
      setExportNotice(t("Could not export settings"));
      return;
    }
    setExportNotice(
      exported.strippedCount > 0
        ? t("Exported {count} configs ({stripped} sensitive fields stripped)", {
            count: exported.exportedKeys.length,
            stripped: exported.strippedCount,
          })
        : t("Exported {count} configs (verified zero secrets)", {
            count: exported.exportedKeys.length,
          }),
    );
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;

    setImportError(null);
    setRestoreNotice(null);
    const raw = await readSelectedTextFile(file);
    if (raw === null) {
      setImportError(t("Invalid backup file"));
      setPendingPreview(null);
      return;
    }

    const parsed = previewConfigBackupImport(raw);
    if (!parsed.ok) {
      setImportError(`${t("Invalid backup file")}: ${parsed.message}`);
      setPendingPreview(null);
      return;
    }
    setPendingPreview(parsed.preview);
  };

  const handleConfirmImport = () => {
    if (!pendingPreview) return;
    let applied;
    try {
      applied = applyConfigBackupImport(pendingPreview);
    } catch {
      setImportError(t("Could not save all settings. Check your storage and retry."));
      return;
    }
    setLastUndoSnapshot(applied.appliedCount ? applied.undoSnapshot : null);
    setPendingPreview(null);
    setImportError(null);
    setRestoreNotice(t("Restored {count} personal configs", { count: applied.appliedCount }));
  };

  const handleUndoRestore = () => {
    if (!lastUndoSnapshot) return;
    let restored;
    try {
      restored = undoConfigBackupImport(lastUndoSnapshot);
    } catch {
      setImportError(t("Could not save all settings. Check your storage and retry."));
      return;
    }
    setImportError(null);
    setLastUndoSnapshot(null);
    setRestoreNotice(
      restored === lastUndoSnapshot.length
        ? t("Restore undone")
        : t("Undo finished. Later edits were kept."),
    );
  };

  return (
    <SettingsSection
      id="custom-personal-backup"
      title={t("Personal config backup")}
      icon={<ShieldCheckIcon className="size-4 text-primary" aria-hidden="true" />}
    >
      <SettingsRow
        title={t("Export sanitized JSON")}
        description={t(
          "Download personal preferences as versioned JSON with all API keys and tokens stripped.",
        )}
        devicePreference
        status={exportNotice}
        control={
          <Button size="sm" variant="outline" onClick={handleExport}>
            <DownloadIcon aria-hidden="true" />
            {t("Export JSON")}
          </Button>
        }
      />

      <SettingsRow
        title={t("Import backup file")}
        description={t(
          "Validate schema and preview changes before restoring. Supports one-click undo.",
        )}
        devicePreference
        control={
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(event) => void handleFileChange(event)}
            />
            <Button size="sm" variant="outline" onClick={() => fileInputRef.current?.click()}>
              <UploadIcon aria-hidden="true" />
              {t("Choose JSON file")}
            </Button>
          </div>
        }
      >
        {importError ? (
          <div className="mt-2 flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            <XCircleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>{importError}</span>
          </div>
        ) : null}

        {pendingPreview ? (
          <div className="mt-2 space-y-2.5 rounded-lg border border-border/70 bg-muted/30 p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-foreground">{t("Import preview")}</span>
              {pendingPreview.exportedAt ? (
                <span className="text-2xs text-muted-foreground">
                  {t("Backup exported at {time}", { time: pendingPreview.exportedAt })}
                </span>
              ) : null}
            </div>
            <p className="text-muted-foreground">
              {t("Summary: {added} added, {updated} updated, {unchanged} unchanged", {
                added: pendingPreview.addedCount,
                updated: pendingPreview.updatedCount,
                unchanged: pendingPreview.unchangedCount,
              })}
            </p>
            <div className="space-y-1.5">
              {pendingPreview.items.map((item) => (
                <div
                  key={item.key}
                  className="flex items-center justify-between gap-2 rounded-md border border-border/50 bg-background/60 px-2.5 py-1.5"
                >
                  <span className="min-w-0 truncate text-foreground">
                    {t(CONFIG_KEY_LABELS[item.key])}
                  </span>
                  <Badge size="sm" variant={DIFF_STATUS_VARIANT[item.status]}>
                    {t(DIFF_STATUS_LABEL[item.status])}
                  </Badge>
                </div>
              ))}
            </div>
            <p className="text-2xs text-muted-foreground">
              {t("Secrets are never imported or exported")}
            </p>
            <div className="flex items-center justify-end gap-2">
              <Button size="xs" variant="ghost-muted" onClick={() => setPendingPreview(null)}>
                {t("Cancel")}
              </Button>
              <Button size="xs" onClick={handleConfirmImport}>
                {t("Confirm restore")}
              </Button>
            </div>
          </div>
        ) : null}

        {restoreNotice ? (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/30 px-3 py-2 text-xs">
            <span className="inline-flex items-center gap-1.5 text-foreground">
              <CheckCircle2Icon className="size-3.5 text-success" aria-hidden="true" />
              {restoreNotice}
            </span>
            {lastUndoSnapshot ? (
              <Button size="xs" variant="outline" onClick={handleUndoRestore}>
                <Undo2Icon aria-hidden="true" />
                {t("Undo restore")}
              </Button>
            ) : null}
          </div>
        ) : null}
      </SettingsRow>
    </SettingsSection>
  );
}
