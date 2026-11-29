import {
  FAILURE_CATEGORY_LABELS,
  FAILURE_DIAGNOSTIC_UI_COPY,
  diagnoseThreadFailure,
  formatFallbackModelSuggestionHint,
  type ThreadFailureActionKind,
  type ThreadFailureCategory,
  type ThreadFailureDiagnosis,
} from "@t3tools/shared/failureDiagnostics";
import {
  ArrowRightLeftIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CircleAlertIcon,
  CopyIcon,
  FileTextIcon,
  GaugeIcon,
  GitBranchIcon,
  PackageXIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  WifiOffIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { Badge } from "../components/ui/badge";
import { Button, type ButtonVariant } from "../components/ui/button";
import { cn } from "../lib/utils";

export interface ThreadFailureMessageLike {
  readonly role?: string | null | undefined;
  readonly text?: string | null | undefined;
  readonly error?: string | null | undefined;
  readonly status?: string | null | undefined;
}

export interface ThreadFailureTurnItemLike {
  readonly type?: string | null | undefined;
  readonly status?: string | null | undefined;
  readonly runId?: string | null | undefined;
  readonly nodeId?: string | null | undefined;
  readonly ordinal?: number | null | undefined;
  readonly id?: string | null | undefined;
  readonly failure?:
    | {
        readonly message?: string | null | undefined;
        readonly class?: string | null | undefined;
        readonly code?: string | null | undefined;
      }
    | null
    | undefined;
}

export interface ThreadFailureRunLike {
  readonly id?: string | null | undefined;
  readonly status?: string | null | undefined;
  readonly rootNodeId?: string | null | undefined;
  readonly ordinal?: number | null | undefined;
}

export interface ThreadFailureRuntimeLike {
  readonly status?: string | null | undefined;
  readonly lastError?: string | null | undefined;
  readonly lastErrorClass?: string | null | undefined;
  readonly lastErrorCode?: string | null | undefined;
}

export interface ExtractLatestThreadFailureInput {
  readonly threadError?: string | null | undefined;
  readonly errorClass?: string | null | undefined;
  readonly errorCode?: string | null | undefined;
  readonly runtime?: ThreadFailureRuntimeLike | null | undefined;
  readonly projection?:
    | {
        readonly runs?: ReadonlyArray<ThreadFailureRunLike> | null | undefined;
        readonly turnItems?: ReadonlyArray<ThreadFailureTurnItemLike> | null | undefined;
      }
    | null
    | undefined;
  readonly messages?: ReadonlyArray<ThreadFailureMessageLike> | null | undefined;
  readonly includeNonFailedRuntime?: boolean | undefined;
}

export interface ExtractedThreadFailure {
  readonly errorMessage: string;
  readonly errorClass: string | null;
  readonly errorCode: string | null;
  readonly source: "explicit" | "runtime" | "projection" | "message";
}

export interface FailureDiagnosticActionCallbacks {
  readonly onSwitchFallbackModel?: (() => void) | undefined;
  readonly onRetry?: (() => void) | undefined;
  readonly onRestoreCheckpoint?: (() => void) | undefined;
  readonly onOpenLogs?: (() => void) | undefined;
  readonly onAdjustPermissions?: (() => void) | undefined;
}

export interface FailureDiagnosticCardProps extends FailureDiagnosticActionCallbacks {
  readonly errorMessage?: string | null | undefined;
  readonly errorClass?: string | null | undefined;
  readonly errorCode?: string | null | undefined;
  readonly failure?: ExtractedThreadFailure | null | undefined;
  readonly diagnosis?: ThreadFailureDiagnosis | null | undefined;
  readonly fallbackModelLabel?: string | null | undefined;
  readonly busyAction?: ThreadFailureActionKind | null | undefined;
  readonly onDismiss?: (() => void) | undefined;
  readonly defaultDetailsOpen?: boolean | undefined;
  readonly className?: string | undefined;
}

export interface WebFailureDiagnosticActionButton {
  readonly kind: ThreadFailureActionKind;
  readonly label: string;
  readonly primary: boolean;
  readonly variant: ButtonVariant;
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly onClick: () => void;
}

export interface WebFailureDiagnosticViewModel {
  readonly diagnosis: ThreadFailureDiagnosis;
  readonly categoryBadgeLabel: string;
  readonly actions: readonly WebFailureDiagnosticActionButton[];
}

function nonEmptyText(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function extractLatestThreadFailure(
  input: ExtractLatestThreadFailureInput | null | undefined,
): ExtractedThreadFailure | null {
  if (!input) return null;

  const explicitError = nonEmptyText(input.threadError);
  const runtimeError = nonEmptyText(input.runtime?.lastError);
  const runtimeMatchesExplicit = explicitError !== null && explicitError === runtimeError;

  if (explicitError !== null) {
    return {
      errorMessage: explicitError,
      errorClass:
        nonEmptyText(input.errorClass) ??
        (runtimeMatchesExplicit ? nonEmptyText(input.runtime?.lastErrorClass) : null),
      errorCode:
        nonEmptyText(input.errorCode) ??
        (runtimeMatchesExplicit ? nonEmptyText(input.runtime?.lastErrorCode) : null),
      source: "explicit",
    };
  }

  const runtimeStatus = nonEmptyText(input.runtime?.status);
  const runtimeIsFailed =
    runtimeStatus === null || runtimeStatus === "failed" || input.includeNonFailedRuntime === true;

  if (runtimeError !== null && runtimeIsFailed) {
    return {
      errorMessage: runtimeError,
      errorClass: nonEmptyText(input.errorClass) ?? nonEmptyText(input.runtime?.lastErrorClass),
      errorCode: nonEmptyText(input.errorCode) ?? nonEmptyText(input.runtime?.lastErrorCode),
      source: "runtime",
    };
  }

  const runs = input.projection?.runs ?? [];
  const turnItems = input.projection?.turnItems ?? [];
  if (runs.length > 0 && turnItems.length > 0) {
    let latestExecuted: ThreadFailureRunLike | null = null;
    for (const run of runs) {
      if (run.status === "queued") continue;
      if (latestExecuted === null || (run.ordinal ?? 0) >= (latestExecuted.ordinal ?? 0)) {
        latestExecuted = run;
      }
    }

    if (latestExecuted?.status === "failed") {
      let latestErrorItem: ThreadFailureTurnItemLike | null = null;
      for (const item of turnItems) {
        if (item.type !== "error" || item.status !== "failed") continue;
        if (latestExecuted.id && item.runId && item.runId !== latestExecuted.id) continue;
        if (latestExecuted.rootNodeId && item.nodeId && item.nodeId !== latestExecuted.rootNodeId) {
          continue;
        }
        if (
          latestErrorItem === null ||
          (item.ordinal ?? 0) > (latestErrorItem.ordinal ?? 0) ||
          ((item.ordinal ?? 0) === (latestErrorItem.ordinal ?? 0) &&
            (item.id ?? "") > (latestErrorItem.id ?? ""))
        ) {
          latestErrorItem = item;
        }
      }

      const failureMessage = nonEmptyText(latestErrorItem?.failure?.message);
      if (failureMessage !== null) {
        return {
          errorMessage: failureMessage,
          errorClass:
            nonEmptyText(latestErrorItem?.failure?.class) ?? nonEmptyText(input.errorClass),
          errorCode: nonEmptyText(latestErrorItem?.failure?.code) ?? nonEmptyText(input.errorCode),
          source: "projection",
        };
      }
    }
  }

  const messages = input.messages ?? [];
  if (messages.length > 0 && runtimeIsFailed) {
    const latestMessage = messages[messages.length - 1];
    const messageError =
      nonEmptyText(latestMessage?.error) ??
      (latestMessage?.status === "failed" ? nonEmptyText(latestMessage.text) : null);
    if (messageError !== null) {
      return {
        errorMessage: messageError,
        errorClass: nonEmptyText(input.errorClass),
        errorCode: nonEmptyText(input.errorCode),
        source: "message",
      };
    }
  }

  return null;
}

function resolveFailureActionCallback(
  kind: ThreadFailureActionKind,
  callbacks: FailureDiagnosticActionCallbacks,
): (() => void) | undefined {
  switch (kind) {
    case "switch_fallback_model":
      return callbacks.onSwitchFallbackModel;
    case "retry":
      return callbacks.onRetry;
    case "restore_checkpoint":
      return callbacks.onRestoreCheckpoint;
    case "inspect_logs":
      return callbacks.onOpenLogs;
    case "adjust_permissions":
      return callbacks.onAdjustPermissions;
  }
}

export function resolveWebFailureDiagnosticViewModel(
  props: Pick<
    FailureDiagnosticCardProps,
    | "errorMessage"
    | "errorClass"
    | "errorCode"
    | "failure"
    | "diagnosis"
    | "busyAction"
    | "onSwitchFallbackModel"
    | "onRetry"
    | "onRestoreCheckpoint"
    | "onOpenLogs"
    | "onAdjustPermissions"
  >,
): WebFailureDiagnosticViewModel | null {
  const effectiveErrorMessage = props.failure?.errorMessage ?? props.errorMessage;
  const effectiveErrorClass = props.failure?.errorClass ?? props.errorClass;
  const effectiveErrorCode = props.failure?.errorCode ?? props.errorCode;

  const diagnosis =
    props.diagnosis ??
    diagnoseThreadFailure({
      errorMessage: effectiveErrorMessage,
      errorClass: effectiveErrorClass,
      errorCode: effectiveErrorCode,
      hasFallbackModel: Boolean(props.onSwitchFallbackModel),
      canRetry: Boolean(props.onRetry),
      canRestoreCheckpoint: Boolean(props.onRestoreCheckpoint),
      hasLogs: Boolean(props.onOpenLogs),
      canAdjustPermissions: Boolean(props.onAdjustPermissions),
    });

  if (diagnosis === null) {
    return null;
  }

  const anyBusy = props.busyAction !== null && props.busyAction !== undefined;
  const boundActions: Array<{
    readonly kind: ThreadFailureActionKind;
    readonly label: string;
    readonly onClick: () => void;
  }> = [];

  for (const action of diagnosis.actions) {
    const handler = resolveFailureActionCallback(action.kind, props);
    if (!handler) continue;
    boundActions.push({
      kind: action.kind,
      label: action.label,
      onClick: handler,
    });
  }

  const actions: WebFailureDiagnosticActionButton[] = boundActions.map((action, index) => {
    const primary = index === 0;
    const variant: ButtonVariant = primary
      ? diagnosis.severity === "warning"
        ? "warning-outline"
        : "default"
      : "outline";
    return {
      kind: action.kind,
      label: action.label,
      primary,
      variant,
      busy: props.busyAction === action.kind,
      disabled: anyBusy,
      onClick: action.onClick,
    };
  });

  return {
    diagnosis,
    categoryBadgeLabel: FAILURE_CATEGORY_LABELS[diagnosis.category],
    actions,
  };
}

function renderCategoryIcon(category: ThreadFailureCategory) {
  switch (category) {
    case "model_capacity":
      return <GaugeIcon aria-hidden="true" className="size-4" />;
    case "network_proxy":
      return <WifiOffIcon aria-hidden="true" className="size-4" />;
    case "permission_blocked":
      return <ShieldAlertIcon aria-hidden="true" className="size-4" />;
    case "missing_dependency":
      return <PackageXIcon aria-hidden="true" className="size-4" />;
    case "build_or_test_failed":
      return <WrenchIcon aria-hidden="true" className="size-4" />;
    case "git_conflict":
      return <GitBranchIcon aria-hidden="true" className="size-4" />;
    case "unknown":
      return <CircleAlertIcon aria-hidden="true" className="size-4" />;
  }
}

function renderActionIcon(kind: ThreadFailureActionKind) {
  switch (kind) {
    case "switch_fallback_model":
      return <ArrowRightLeftIcon aria-hidden="true" />;
    case "retry":
      return <RefreshCwIcon aria-hidden="true" />;
    case "restore_checkpoint":
      return <RotateCcwIcon aria-hidden="true" />;
    case "inspect_logs":
      return <FileTextIcon aria-hidden="true" />;
    case "adjust_permissions":
      return <ShieldCheckIcon aria-hidden="true" />;
  }
}

async function copyDetailsToClipboard(text: string): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
    return false;
  }
  return navigator.clipboard.writeText(text).then(
    () => true,
    () => false,
  );
}

export function FailureDiagnosticCard(props: FailureDiagnosticCardProps) {
  const [detailsOpen, setDetailsOpen] = useState(props.defaultDetailsOpen === true);
  const [copied, setCopied] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears temporary copied confirmation timer on unmount or re-copy
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const viewModel = resolveWebFailureDiagnosticViewModel(props);
  if (viewModel === null) {
    return null;
  }

  const { diagnosis, categoryBadgeLabel, actions } = viewModel;
  const isWarning = diagnosis.severity === "warning";
  const hasFallbackButton = actions.some((action) => action.kind === "switch_fallback_model");
  const fallbackModelLabel = nonEmptyText(props.fallbackModelLabel);

  const handleCopyRawDetails = () => {
    void copyDetailsToClipboard(diagnosis.rawDetails).then((ok) => {
      if (ok) setCopied(true);
    });
  };

  return (
    <section
      role="alert"
      aria-live="polite"
      data-slot="failure-diagnostic-card"
      data-category={diagnosis.category}
      data-severity={diagnosis.severity}
      className={cn(
        "rounded-xl border px-3.5 py-3 shadow-xs backdrop-blur-sm",
        isWarning
          ? "border-warning/32 bg-warning-surface text-foreground"
          : "border-error/32 bg-error-surface text-foreground",
        props.className,
      )}
    >
      <div className="flex items-start gap-2.5">
        <div
          className={cn(
            "mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg border",
            isWarning
              ? "border-warning/25 bg-warning/10 text-warning"
              : "border-error/25 bg-error/10 text-error",
          )}
        >
          {renderCategoryIcon(diagnosis.category)}
        </div>

        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold leading-snug text-foreground">
                {diagnosis.title}
              </h3>
              <Badge size="sm" variant={isWarning ? "warning" : "error"}>
                {categoryBadgeLabel}
              </Badge>
            </div>
            {props.onDismiss ? (
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={FAILURE_DIAGNOSTIC_UI_COPY.dismissLabel}
                onClick={props.onDismiss}
              >
                <XIcon aria-hidden="true" />
              </Button>
            ) : null}
          </div>

          <div className="space-y-1">
            <p className="text-xs leading-relaxed text-foreground/90">{diagnosis.summary}</p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {diagnosis.suggestion}
              {hasFallbackButton && fallbackModelLabel
                ? formatFallbackModelSuggestionHint(fallbackModelLabel)
                : null}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            {actions.map((action) => (
              <Button
                key={action.kind}
                size="xs"
                variant={action.variant}
                disabled={action.disabled}
                onClick={action.onClick}
              >
                {renderActionIcon(action.kind)}
                <span>{action.busy ? `${action.label}…` : action.label}</span>
              </Button>
            ))}

            {diagnosis.rawDetails.length > 0 ? (
              <Button
                size="xs"
                variant="ghost-muted"
                aria-expanded={detailsOpen}
                onClick={() => setDetailsOpen((open) => !open)}
              >
                {detailsOpen ? (
                  <ChevronUpIcon aria-hidden="true" />
                ) : (
                  <ChevronDownIcon aria-hidden="true" />
                )}
                <span>
                  {detailsOpen
                    ? FAILURE_DIAGNOSTIC_UI_COPY.hideRawDetails
                    : FAILURE_DIAGNOSTIC_UI_COPY.showRawDetails}
                </span>
              </Button>
            ) : null}
          </div>

          {detailsOpen && diagnosis.rawDetails.length > 0 ? (
            <div className="space-y-1.5 rounded-lg border border-border/70 bg-background/75 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-2xs font-medium text-muted-foreground">
                  {FAILURE_DIAGNOSTIC_UI_COPY.rawDetailsHeading}
                </span>
                <Button size="xs" variant="ghost-muted" onClick={handleCopyRawDetails}>
                  {copied ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
                  <span>
                    {copied
                      ? FAILURE_DIAGNOSTIC_UI_COPY.copiedRawDetails
                      : FAILURE_DIAGNOSTIC_UI_COPY.copyRawDetails}
                  </span>
                </Button>
              </div>
              <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words font-mono text-2xs leading-relaxed text-muted-foreground">
                {diagnosis.rawDetails}
              </pre>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
