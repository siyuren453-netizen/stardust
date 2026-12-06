import type { EnvironmentId } from "@t3tools/contracts";
import {
  ArchiveIcon,
  FolderArchiveIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  Trash2Icon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { formatBytes } from "../lib/formatBytes";
import { fetchWebCustomApi } from "./customHttpClient";
import { useWindowsStorageText } from "./i18n/windowsStorageText";

interface SubagentCandidateItem {
  readonly id: string;
  readonly name: string;
  readonly sourceKind: "antigravity-brain" | "scratch";
  readonly path: string;
  readonly fileCount: number;
  readonly totalBytes: number;
  readonly modifiedAt: string;
  readonly ageDays: number;
}

interface SubagentArchivedItem {
  readonly id: string;
  readonly name: string;
  readonly sourceKind: "antigravity-brain" | "scratch";
  readonly originalPath: string;
  readonly archivedAt: string;
  readonly fileCount: number;
  readonly totalBytes: number;
  readonly sha256Sample: string;
  readonly originalExists: boolean;
}

interface SubagentArchivesPayload {
  readonly scannedAt: string;
  readonly staleAfterDays: number;
  readonly candidates: ReadonlyArray<SubagentCandidateItem>;
  readonly archives: ReadonlyArray<SubagentArchivedItem>;
}

const ARCHIVES_ENDPOINT = "/api/custom/subagent-archives";
const ARCHIVE_ACTION_ENDPOINT = "/api/custom/subagent-archives/archive";
const RESTORE_ACTION_ENDPOINT = "/api/custom/subagent-archives/restore";
const DELETE_ACTION_ENDPOINT = "/api/custom/subagent-archives/delete";
const ARCHIVES_TIMEOUT_MS = 60_000;

function formatArchiveDate(iso: string, locale: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return iso;
  return new Date(parsed).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
}

type ArchiveCardError =
  | { readonly kind: "load"; readonly detail: string | null }
  | { readonly kind: "archive"; readonly detail: string | null }
  | { readonly kind: "restore"; readonly detail: string | null }
  | { readonly kind: "delete"; readonly detail: string | null }
  | { readonly kind: "restore-cleanup-incomplete" }
  | { readonly kind: "restore-conflict" };

type InventoryFetchResult =
  | { readonly ok: true; readonly data: SubagentArchivesPayload }
  | { readonly ok: false; readonly detail: string | null };

async function fetchArchiveInventory(
  environmentId: EnvironmentId,
  signal?: AbortSignal,
): Promise<InventoryFetchResult> {
  try {
    const response = await fetchWebCustomApi(ARCHIVES_ENDPOINT, {
      method: "GET",
      environmentId,
      timeoutMs: ARCHIVES_TIMEOUT_MS,
      headers: { Accept: "application/json" },
      ...(signal !== undefined ? { signal } : {}),
    });
    const raw = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !raw || !Array.isArray(raw.candidates) || !Array.isArray(raw.archives)) {
      const detail =
        raw && typeof raw.error === "string" && raw.error.trim().length > 0
          ? raw.error
          : `HTTP ${response.status}`;
      return { ok: false, detail };
    }
    return { ok: true, data: raw as unknown as SubagentArchivesPayload };
  } catch (cause) {
    return {
      ok: false,
      detail: cause instanceof Error ? cause.message : null,
    };
  }
}

async function postArchiveJson(
  endpoint: string,
  environmentId: EnvironmentId,
  body: Record<string, string>,
): Promise<
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly status: number;
      readonly code: string | null;
      readonly detail: string | null;
    }
> {
  try {
    const response = await fetchWebCustomApi(endpoint, {
      method: "POST",
      environmentId,
      timeoutMs: ARCHIVES_TIMEOUT_MS,
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    const raw = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok) {
      const detail =
        raw && typeof raw.error === "string" && raw.error.trim().length > 0
          ? raw.error
          : `HTTP ${response.status}`;
      const code = raw && typeof raw.code === "string" ? raw.code : null;
      return { ok: false, status: response.status, code, detail };
    }
    return { ok: true };
  } catch (cause) {
    return {
      ok: false,
      status: 0,
      code: null,
      detail: cause instanceof Error ? cause.message : null,
    };
  }
}

export function SubagentArchiveCard({
  environmentId,
  canWrite = true,
}: {
  readonly environmentId: EnvironmentId;
  readonly canWrite?: boolean;
}) {
  const { t, locale } = useWindowsStorageText();
  const [payload, setPayload] = useState<SubagentArchivesPayload | null>(null);
  const [loadedEnvId, setLoadedEnvId] = useState<EnvironmentId | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [busyAction, setBusyAction] = useState<{
    readonly id: string;
    readonly kind: "archive" | "restore" | "delete";
  } | null>(null);
  const busyId = busyAction?.id ?? null;
  const [errorState, setErrorState] = useState<ArchiveCardError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loading = refreshing || loadedEnvId !== environmentId;

  const refreshInventory = async () => {
    setRefreshing(true);
    setErrorState(null);
    const outcome = await fetchArchiveInventory(environmentId);
    setLoadedEnvId(environmentId);
    setRefreshing(false);
    if (outcome.ok) {
      setPayload(outcome.data);
    } else {
      setErrorState({ kind: "load", detail: outcome.detail });
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Synchronize initial subagent archive inventory from server HTTP route when environment changes.
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    void fetchArchiveInventory(environmentId, controller.signal).then((outcome) => {
      if (cancelled || controller.signal.aborted) return;
      setLoadedEnvId(environmentId);
      if (outcome.ok) {
        setPayload(outcome.data);
        setErrorState(null);
      } else {
        setErrorState({ kind: "load", detail: outcome.detail });
      }
    });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [environmentId]);

  const handleArchive = async (candidate: SubagentCandidateItem) => {
    setBusyAction({ id: candidate.id, kind: "archive" });
    setErrorState(null);
    setNotice(null);
    const outcome = await postArchiveJson(ARCHIVE_ACTION_ENDPOINT, environmentId, {
      candidateId: candidate.id,
    });
    if (!outcome.ok) {
      setErrorState({ kind: "archive", detail: outcome.detail });
      setBusyAction(null);
      return;
    }
    setNotice(
      t("Subagent archive success", {
        name: candidate.name,
        size: formatBytes(candidate.totalBytes),
      }),
    );
    await refreshInventory();
    setBusyAction(null);
  };

  const handleRestore = async (entry: SubagentArchivedItem) => {
    setBusyAction({ id: entry.id, kind: "restore" });
    setErrorState(null);
    setNotice(null);
    const outcome = await postArchiveJson(RESTORE_ACTION_ENDPOINT, environmentId, {
      archiveId: entry.id,
    });
    if (!outcome.ok) {
      if (outcome.code === "restore_cleanup_incomplete") {
        setErrorState({ kind: "restore-cleanup-incomplete" });
      } else if (outcome.status === 409 || outcome.code === "target_exists") {
        setErrorState({ kind: "restore-conflict" });
      } else {
        setErrorState({ kind: "restore", detail: outcome.detail });
      }
      setBusyAction(null);
      return;
    }
    setNotice(t("Subagent restore success", { name: entry.name }));
    await refreshInventory();
    setBusyAction(null);
  };

  const handleDelete = async (entry: SubagentArchivedItem) => {
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        t("Subagent delete confirm", {
          name: entry.name,
          size: formatBytes(entry.totalBytes),
        }),
      )
    ) {
      return;
    }
    setBusyAction({ id: entry.id, kind: "delete" });
    setErrorState(null);
    setNotice(null);
    const outcome = await postArchiveJson(DELETE_ACTION_ENDPOINT, environmentId, {
      archiveId: entry.id,
    });
    if (!outcome.ok) {
      setErrorState({ kind: "delete", detail: outcome.detail });
      setBusyAction(null);
      return;
    }
    setNotice(
      t("Subagent delete success", {
        name: entry.name,
        size: formatBytes(entry.totalBytes),
      }),
    );
    await refreshInventory();
    setBusyAction(null);
  };

  const errorMessage =
    errorState === null
      ? null
      : errorState.kind === "restore-cleanup-incomplete"
        ? t("Subagent restore cleanup incomplete")
        : errorState.kind === "restore-conflict"
          ? t("Subagent restore conflict")
          : errorState.kind === "load"
            ? `${t("Subagent load failed")}: ${errorState.detail ?? t("Subagent network error")}`
            : errorState.kind === "archive"
              ? `${t("Subagent archive failed")}: ${errorState.detail ?? t("Subagent network error")}`
              : errorState.kind === "delete"
                ? `${t("Subagent delete failed")}: ${errorState.detail ?? t("Subagent network error")}`
                : `${t("Subagent restore failed")}: ${errorState.detail ?? t("Subagent network error")}`;

  const staleAfterDays = payload?.staleAfterDays ?? 7;
  const candidates = payload?.candidates ?? [];
  const archives = payload?.archives ?? [];

  return (
    <section
      className="space-y-4 rounded-xl border border-border bg-card p-4 shadow-xs/5 sm:p-5"
      data-testid="subagent-archive-card"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
            <FolderArchiveIcon aria-hidden="true" className="size-4 shrink-0 text-primary" />
            <span>{t("Subagent archive title")}</span>
          </h2>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t("Subagent archive subtitle", { days: staleAfterDays })}
          </p>
        </div>
        <Button
          size="xs"
          variant="outline"
          disabled={loading || busyId !== null}
          onClick={() => void refreshInventory()}
        >
          <RefreshCwIcon aria-hidden="true" />
          <span>{loading ? t("Subagent archive scanning") : t("Subagent archive refresh")}</span>
        </Button>
      </div>

      {errorMessage ? (
        <p
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
        >
          {errorMessage}
        </p>
      ) : null}

      {notice ? (
        <p
          role="status"
          className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-foreground"
        >
          {notice}
        </p>
      ) : null}

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-muted-foreground">
            {t("Subagent candidates heading")}
          </h3>
          <Badge size="sm" variant="secondary">
            {candidates.length}
          </Badge>
        </div>
        {candidates.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border/70 bg-muted/20 px-3.5 py-3 text-xs text-muted-foreground">
            {t("Subagent candidates empty", { days: staleAfterDays })}
          </p>
        ) : (
          <ul className="overflow-hidden rounded-lg border border-border/80 bg-background/40">
            {candidates.map((candidate) => {
              const isArchiving = busyId === candidate.id;
              return (
                <li
                  key={candidate.id}
                  className="flex flex-wrap items-center gap-3 border-b border-border/60 px-3.5 py-2.5 last:border-b-0"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate font-mono text-xs font-semibold text-foreground">
                        {candidate.name}
                      </span>
                      <Badge size="sm" variant="secondary">
                        {candidate.sourceKind === "antigravity-brain"
                          ? t("Subagent kind brain")
                          : t("Subagent kind scratch")}
                      </Badge>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs text-muted-foreground tabular-nums">
                      <span>{formatBytes(candidate.totalBytes)}</span>
                      <span>·</span>
                      <span>{t("Subagent file count", { count: candidate.fileCount })}</span>
                      <span>·</span>
                      <span>{t("Subagent age days", { days: candidate.ageDays })}</span>
                    </div>
                  </div>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={!canWrite || loading || busyId !== null}
                    onClick={() => void handleArchive(candidate)}
                  >
                    <ArchiveIcon aria-hidden="true" />
                    <span>
                      {isArchiving ? t("Subagent archiving") : t("Subagent archive action")}
                    </span>
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="space-y-2 border-t border-border/60 pt-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-muted-foreground">
            {t("Subagent archived heading")}
          </h3>
          <Badge size="sm" variant="secondary">
            {archives.length}
          </Badge>
        </div>
        {archives.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border/70 bg-muted/20 px-3.5 py-3 text-xs text-muted-foreground">
            {t("Subagent archived empty")}
          </p>
        ) : (
          <ul className="overflow-hidden rounded-lg border border-border/80 bg-background/40">
            {archives.map((entry) => {
              const isRestoring = busyAction?.id === entry.id && busyAction.kind === "restore";
              const isDeleting = busyAction?.id === entry.id && busyAction.kind === "delete";
              return (
                <li
                  key={entry.id}
                  className="flex flex-wrap items-center gap-3 border-b border-border/60 px-3.5 py-2.5 last:border-b-0"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate font-mono text-xs font-semibold text-foreground">
                        {entry.name}
                      </span>
                      <Badge size="sm" variant="outline">
                        {entry.sourceKind === "antigravity-brain"
                          ? t("Subagent kind brain")
                          : t("Subagent kind scratch")}
                      </Badge>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs text-muted-foreground tabular-nums">
                      <span>{formatBytes(entry.totalBytes)}</span>
                      <span>·</span>
                      <span>{t("Subagent file count", { count: entry.fileCount })}</span>
                      <span>·</span>
                      <span>
                        {t("Subagent archived at", {
                          time: formatArchiveDate(entry.archivedAt, locale),
                        })}
                      </span>
                    </div>
                    <p className="truncate font-mono text-2xs text-muted-foreground/80">
                      {entry.originalPath}
                    </p>
                    {entry.originalExists ? (
                      <p className="text-2xs text-destructive">
                        {t("Subagent original exists warning")}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={!canWrite || loading || busyId !== null}
                      onClick={() => void handleRestore(entry)}
                    >
                      <RotateCcwIcon aria-hidden="true" />
                      <span>
                        {isRestoring ? t("Subagent restoring") : t("Subagent restore action")}
                      </span>
                    </Button>
                    <Button
                      size="xs"
                      variant="destructive-outline"
                      disabled={!canWrite || loading || busyId !== null}
                      onClick={() => void handleDelete(entry)}
                    >
                      <Trash2Icon aria-hidden="true" />
                      <span>
                        {isDeleting ? t("Subagent deleting") : t("Subagent delete action")}
                      </span>
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
