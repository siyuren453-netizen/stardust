import {
  FAILURE_CATEGORY_LABELS,
  FAILURE_DIAGNOSTIC_UI_COPY,
  diagnoseThreadFailure,
  formatFallbackModelSuggestionHint,
  type ThreadFailureActionKind,
  type ThreadFailureCategory,
  type ThreadFailureDiagnosis,
} from "@t3tools/shared/failureDiagnostics";
import * as Clipboard from "expo-clipboard";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { Button, type ButtonProps } from "../components/ui/Button";
import { cn } from "../lib/cn";

export interface MobileThreadRuntimeFailureLike {
  readonly status?: string | null | undefined;
  readonly lastError?: string | null | undefined;
  readonly lastErrorClass?: string | null | undefined;
  readonly lastErrorCode?: string | null | undefined;
}

export interface MobileThreadFailureSourceInput {
  readonly errorMessage?: string | null | undefined;
  readonly errorClass?: string | null | undefined;
  readonly errorCode?: string | null | undefined;
  readonly runtime?: MobileThreadRuntimeFailureLike | null | undefined;
  readonly includeNonFailedRuntime?: boolean | undefined;
}

export interface ExtractedMobileThreadFailure {
  readonly errorMessage: string;
  readonly errorClass: string | null;
  readonly errorCode: string | null;
  readonly source: "explicit" | "runtime";
}

export interface MobileFailureActionCallbacks {
  readonly onSwitchFallbackModel?: (() => void) | undefined;
  readonly onRetry?: (() => void) | undefined;
  readonly onRestoreCheckpoint?: (() => void) | undefined;
  readonly onOpenLogs?: (() => void) | undefined;
  readonly onAdjustPermissions?: (() => void) | undefined;
}

export interface FailureDiagnosticCardProps extends MobileFailureActionCallbacks {
  readonly errorMessage?: string | null | undefined;
  readonly errorClass?: string | null | undefined;
  readonly errorCode?: string | null | undefined;
  readonly runtime?: MobileThreadRuntimeFailureLike | null | undefined;
  readonly failure?: ExtractedMobileThreadFailure | null | undefined;
  readonly diagnosis?: ThreadFailureDiagnosis | null | undefined;
  readonly fallbackModelLabel?: string | null | undefined;
  readonly busyAction?: ThreadFailureActionKind | null | undefined;
  readonly onDismiss?: (() => void) | undefined;
  readonly defaultDetailsOpen?: boolean | undefined;
  readonly className?: string | undefined;
}

export interface MobileFailureActionButtonModel {
  readonly kind: ThreadFailureActionKind;
  readonly label: string;
  readonly icon: AppSymbolName;
  readonly primary: boolean;
  readonly tone: NonNullable<ButtonProps["tone"]>;
  readonly loading: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
}

export interface MobileFailureCardViewModel {
  readonly diagnosis: ThreadFailureDiagnosis;
  readonly categoryBadgeLabel: string;
  readonly categorySymbol: AppSymbolName;
  readonly actions: readonly MobileFailureActionButtonModel[];
}

const CATEGORY_SYMBOLS: Readonly<Record<ThreadFailureCategory, AppSymbolName>> = {
  model_capacity: "bolt.circle",
  network_proxy: "wifi.slash",
  permission_blocked: "exclamationmark.shield",
  missing_dependency: "wrench.and.screwdriver",
  build_or_test_failed: "hammer",
  git_conflict: "arrow.triangle.branch",
  unknown: "exclamationmark.triangle",
};

const ACTION_SYMBOLS: Readonly<Record<ThreadFailureActionKind, AppSymbolName>> = {
  switch_fallback_model: "arrow.left.arrow.right",
  retry: "arrow.clockwise",
  restore_checkpoint: "arrow.uturn.backward",
  inspect_logs: "doc.text",
  adjust_permissions: "slider.horizontal.3",
};

function nonEmptyText(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function resolveMobileFailureSymbol(category: ThreadFailureCategory): AppSymbolName {
  return CATEGORY_SYMBOLS[category];
}

export function resolveMobileFailureActionIcon(kind: ThreadFailureActionKind): AppSymbolName {
  return ACTION_SYMBOLS[kind];
}

export function extractMobileThreadFailure(
  input: MobileThreadFailureSourceInput | null | undefined,
): ExtractedMobileThreadFailure | null {
  if (!input) return null;

  const explicitError = nonEmptyText(input.errorMessage);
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

  return null;
}

export function resolveMobileFailureActionCallback(
  kind: ThreadFailureActionKind,
  callbacks: MobileFailureActionCallbacks,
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

export function resolveMobileFailureCardViewModel(
  props: Pick<
    FailureDiagnosticCardProps,
    | "errorMessage"
    | "errorClass"
    | "errorCode"
    | "runtime"
    | "failure"
    | "diagnosis"
    | "busyAction"
    | "onSwitchFallbackModel"
    | "onRetry"
    | "onRestoreCheckpoint"
    | "onOpenLogs"
    | "onAdjustPermissions"
  >,
): MobileFailureCardViewModel | null {
  const extracted =
    props.failure ??
    extractMobileThreadFailure({
      errorMessage: props.errorMessage,
      errorClass: props.errorClass,
      errorCode: props.errorCode,
      runtime: props.runtime,
    });

  const diagnosis =
    props.diagnosis ??
    diagnoseThreadFailure({
      errorMessage: extracted?.errorMessage ?? null,
      errorClass: extracted?.errorClass ?? props.errorClass ?? null,
      errorCode: extracted?.errorCode ?? props.errorCode ?? null,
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
    readonly onPress: () => void;
  }> = [];

  for (const action of diagnosis.actions) {
    const handler = resolveMobileFailureActionCallback(action.kind, props);
    if (!handler) continue;
    boundActions.push({
      kind: action.kind,
      label: action.label,
      onPress: handler,
    });
  }

  const actions: MobileFailureActionButtonModel[] = boundActions.map((action, index) => {
    const primary = index === 0;
    return {
      kind: action.kind,
      label: action.label,
      icon: ACTION_SYMBOLS[action.kind],
      primary,
      tone: primary ? "primary" : "secondary",
      loading: props.busyAction === action.kind,
      disabled: anyBusy,
      onPress: action.onPress,
    };
  });

  return {
    diagnosis,
    categoryBadgeLabel: FAILURE_CATEGORY_LABELS[diagnosis.category],
    categorySymbol: CATEGORY_SYMBOLS[diagnosis.category],
    actions,
  };
}

export function FailureDiagnosticCard(props: FailureDiagnosticCardProps) {
  const [detailsOpen, setDetailsOpen] = useState(props.defaultDetailsOpen === true);
  const [copied, setCopied] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears temporary copied confirmation timer on unmount or re-copy
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);

  const viewModel = resolveMobileFailureCardViewModel(props);
  if (viewModel === null) {
    return null;
  }

  const { diagnosis, categoryBadgeLabel, categorySymbol, actions } = viewModel;
  const isWarning = diagnosis.severity === "warning";
  const hasFallbackButton = actions.some((action) => action.kind === "switch_fallback_model");
  const fallbackModelLabel = nonEmptyText(props.fallbackModelLabel);

  const handleCopyRawDetails = () => {
    void Clipboard.setStringAsync(diagnosis.rawDetails).then(
      () => setCopied(true),
      () => undefined,
    );
  };

  return (
    <View
      accessibilityRole="alert"
      className={cn(
        "mx-3 mb-2 gap-3 rounded-2xl border bg-card-alt p-3.5",
        isWarning ? "border-warning-border" : "border-danger-border",
        props.className,
      )}
    >
      <View className="flex-row items-start gap-2.5">
        <View
          className={cn(
            "mt-0.5 h-7 w-7 items-center justify-center rounded-lg border",
            isWarning ? "border-warning-border bg-warning" : "border-danger-border bg-danger",
          )}
        >
          <SymbolView
            name={categorySymbol}
            size={15}
            tintColorClassName={
              isWarning ? "accent-warning-foreground" : "accent-danger-foreground"
            }
          />
        </View>

        <View className="min-w-0 flex-1 gap-1">
          <View className="flex-row items-center justify-between gap-2">
            <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-1.5">
              <AppText textRole="footnote" className="font-t3-bold text-foreground">
                {diagnosis.title}
              </AppText>
              <View
                className={cn(
                  "rounded-md border px-1.5 py-0.5",
                  isWarning ? "border-warning-border bg-warning" : "border-danger-border bg-danger",
                )}
              >
                <AppText
                  textRole="micro"
                  className={cn(
                    "font-t3-medium",
                    isWarning ? "text-warning-foreground" : "text-danger-foreground",
                  )}
                >
                  {categoryBadgeLabel}
                </AppText>
              </View>
            </View>

            {props.onDismiss ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={FAILURE_DIAGNOSTIC_UI_COPY.dismissLabel}
                hitSlop={10}
                onPress={props.onDismiss}
                className="min-h-7 min-w-7 items-center justify-center rounded-full active:opacity-65"
              >
                <SymbolView name="xmark" size={14} tintColorClassName="accent-icon-muted" />
              </Pressable>
            ) : null}
          </View>

          <AppText textRole="label" className="leading-relaxed text-foreground-secondary">
            {diagnosis.summary}
          </AppText>
          <AppText textRole="caption" className="leading-relaxed text-foreground-muted">
            {diagnosis.suggestion}
            {hasFallbackButton && fallbackModelLabel
              ? formatFallbackModelSuggestionHint(fallbackModelLabel)
              : ""}
          </AppText>
        </View>
      </View>

      {actions.length > 0 ? (
        <View className="flex-row flex-wrap items-center gap-2">
          {actions.map((action) => (
            <Button
              key={action.kind}
              label={action.label}
              icon={action.icon}
              tone={action.tone}
              size="compact"
              loading={action.loading}
              disabled={action.disabled}
              onPress={action.onPress}
            />
          ))}
        </View>
      ) : null}

      {diagnosis.rawDetails.length > 0 ? (
        <View className="gap-2 border-t border-border-subtle pt-2.5">
          <View className="flex-row items-center justify-between gap-2">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                detailsOpen
                  ? FAILURE_DIAGNOSTIC_UI_COPY.hideRawDetails
                  : FAILURE_DIAGNOSTIC_UI_COPY.showRawDetails
              }
              accessibilityState={{ expanded: detailsOpen }}
              hitSlop={8}
              onPress={() => setDetailsOpen((open) => !open)}
              className="flex-row items-center gap-1 py-1 active:opacity-65"
            >
              <SymbolView
                name={detailsOpen ? "chevron.up" : "chevron.down"}
                size={12}
                tintColorClassName="accent-icon-muted"
              />
              <AppText textRole="caption" className="font-t3-medium text-foreground-muted">
                {detailsOpen
                  ? FAILURE_DIAGNOSTIC_UI_COPY.hideRawDetails
                  : FAILURE_DIAGNOSTIC_UI_COPY.showRawDetails}
              </AppText>
            </Pressable>

            {detailsOpen ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  copied
                    ? FAILURE_DIAGNOSTIC_UI_COPY.copiedRawDetailsAria
                    : FAILURE_DIAGNOSTIC_UI_COPY.copyRawDetailsAria
                }
                hitSlop={8}
                onPress={handleCopyRawDetails}
                className="flex-row items-center gap-1 rounded-lg bg-subtle px-2 py-1 active:opacity-65"
              >
                <SymbolView
                  name={copied ? "checkmark" : "doc.on.doc"}
                  size={12}
                  tintColorClassName="accent-primary"
                />
                <AppText textRole="micro" className="font-t3-medium text-primary-text">
                  {copied
                    ? FAILURE_DIAGNOSTIC_UI_COPY.copiedRawDetails
                    : FAILURE_DIAGNOSTIC_UI_COPY.copyRawDetails}
                </AppText>
              </Pressable>
            ) : null}
          </View>

          {detailsOpen ? (
            <View className="rounded-xl border border-border-subtle bg-subtle p-2.5">
              <AppText selectable textRole="micro" className="font-mono text-foreground-secondary">
                {diagnosis.rawDetails}
              </AppText>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
