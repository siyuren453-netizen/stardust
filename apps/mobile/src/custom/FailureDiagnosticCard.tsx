import {
  DEFAULT_MODEL_FALLBACK_CHAINS,
  type ChatAttachment,
  type MessageId,
  type ModelSelection,
  type OrchestrationMessageContext,
  type ProviderInstanceId,
  type ProviderInteractionMode,
  type RunId,
  type RuntimeMode,
  type ThreadId,
} from "@t3tools/contracts";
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

export interface MobileFallbackModelOptionDescriptorLike {
  readonly id: string;
  readonly type: string;
  readonly options?: ReadonlyArray<{ readonly id: string }> | undefined;
}

export interface MobileFallbackProviderModelLike {
  readonly slug: string;
  readonly name: string;
  readonly subProvider?: string | undefined;
  readonly isDefault?: boolean | undefined;
  readonly capabilities?:
    | {
        readonly optionDescriptors?:
          | ReadonlyArray<MobileFallbackModelOptionDescriptorLike>
          | undefined;
      }
    | null
    | undefined;
}

export interface MobileFallbackProviderLike {
  readonly instanceId: ProviderInstanceId;
  readonly driver?: string | undefined;
  readonly displayName?: string | undefined;
  readonly enabled: boolean;
  readonly installed?: boolean | undefined;
  readonly status?: string | undefined;
  readonly availability?: "available" | "unavailable" | undefined;
  readonly auth?: { readonly status?: string | undefined } | undefined;
  readonly models: ReadonlyArray<MobileFallbackProviderModelLike>;
  readonly subProviders?:
    | ReadonlyArray<{
        readonly name: string;
        readonly unavailableReason?: string | undefined;
      }>
    | undefined;
}

export interface MobileFallbackFailureSignalLike {
  readonly errorMessage?: string | null | undefined;
  readonly errorClass?: string | null | undefined;
  readonly errorCode?: string | null | undefined;
}

export interface ResolveMobileFallbackModelCandidateInput {
  readonly currentModelSelection: ModelSelection | null | undefined;
  readonly providers: ReadonlyArray<MobileFallbackProviderLike> | null | undefined;
  readonly modelFallbackChains?: Readonly<Record<string, ReadonlyArray<string>>> | null | undefined;
  readonly providerFallbackChains?:
    | Readonly<Record<string, ReadonlyArray<string>>>
    | null
    | undefined;
  readonly failure?: MobileFallbackFailureSignalLike | null | undefined;
}

export interface MobileFallbackModelCandidate {
  readonly instanceId: ProviderInstanceId;
  readonly model: string;
  readonly label: string;
  readonly providerLabel: string;
  readonly selection: ModelSelection;
}

export interface MobileRetryableUserMessageLike {
  readonly id?: MessageId | string | undefined;
  readonly role: string;
  readonly text: string;
  readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
  readonly context?: OrchestrationMessageContext | undefined;
}

export interface MobileFailureRetryRunLike {
  readonly id: string;
  readonly status?: string | null | undefined;
  readonly ordinal?: number | null | undefined;
  readonly userMessageId?: MessageId | string | null | undefined;
  readonly manualContinuationOfRunId?: string | null | undefined;
  readonly providerFallbackOfRunId?: string | null | undefined;
}

export interface BuildMobileFailureRetryTurnInputArgs {
  readonly threadId: ThreadId;
  readonly messageId: MessageId;
  readonly modelSelection?: ModelSelection | null | undefined;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly resumableRunId?: RunId | null | undefined;
  readonly canResume?: boolean | undefined;
  readonly sourceUserMessage?: MobileRetryableUserMessageLike | null | undefined;
  readonly fallbackText: string;
}

export interface MobileFailureRetryTurnInput {
  readonly creationSource: "mobile";
  readonly threadId: ThreadId;
  readonly manualContinuationOfRunId?: RunId;
  readonly modelSelection?: ModelSelection;
  readonly message: {
    readonly messageId: MessageId;
    readonly role: "user";
    readonly text: string;
    readonly attachments: ReadonlyArray<ChatAttachment>;
    readonly context?: OrchestrationMessageContext;
  };
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly dispatchMode: "start";
}

const PROVIDER_LEVEL_FAILURE_CLASSES = new Set([
  "usage_limit",
  "rate_limit",
  "quota_exceeded",
  "quota",
  "billing",
  "payment_required",
  "auth",
  "auth_error",
  "authentication_error",
  "authorization_error",
  "provider_unavailable",
  "service_unavailable",
]);

const PROVIDER_LEVEL_FAILURE_PATTERN =
  /usage[_ -]?limit|rate[ _-]?limit|too many requests|\b429\b|\b402\b|\b401\b|\b403\b|\b502\b|\b503\b|\b504\b|\b529\b|\bquota\b|insufficient[_ ]quota|insufficient[_ ]balance|credit balance is too low|out of credits|payment required|billing|spend(?:ing)? limit|plan limit|reached your .*limit|chatgpt_(?:workspace_)?usage_limit|\bunauthorized\b|\bforbidden\b|invalid[_ ]api[_ ]key|invalid[_ ]credential|authentication failed|auth(?:entication)? (?:failed|expired|required)|not logged in|session expired|token.*expired|sign in again|requires oauth|account.*suspended|organization.*disabled|service unavailable|bad gateway|gateway timeout|provider unavailable|upstream.*(?:unavailable|down|error)|\u9650\u6d41|\u989d\u5ea6|\u6b20\u8d39|\u4f59\u989d\u4e0d\u8db3|\u9274\u6743|\u8ba4\u8bc1\u5931\u8d25|\u5bc6\u94a5\u65e0\u6548|\u5b95\u673a|\u670d\u52a1\u4e0d\u53ef\u7528/i;

const CATEGORY_SYMBOLS: Readonly<Record<ThreadFailureCategory, AppSymbolName>> = {
  context_overflow: "arrow.down.right.and.arrow.up.left",
  auth_expired: "person.fill.xmark",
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

function isMobileProviderLevelFailure(
  failure: MobileFallbackFailureSignalLike | null | undefined,
): boolean {
  if (!failure) return false;
  const normalizedClass = nonEmptyText(failure.errorClass)?.toLowerCase() ?? "";
  if (PROVIDER_LEVEL_FAILURE_CLASSES.has(normalizedClass)) {
    return true;
  }
  const combined = [
    nonEmptyText(failure.errorMessage),
    nonEmptyText(failure.errorCode),
    nonEmptyText(failure.errorClass),
  ]
    .filter((part): part is string => part !== null)
    .join("\n");
  if (combined.length === 0) return false;
  return PROVIDER_LEVEL_FAILURE_PATTERN.test(combined);
}

function isMobileModelAvailableOnProvider(
  model: MobileFallbackProviderModelLike,
  provider: MobileFallbackProviderLike,
): boolean {
  if (!model.subProvider || !provider.subProviders || provider.subProviders.length === 0) {
    return true;
  }
  const sub = provider.subProviders.find((entry) => entry.name === model.subProvider);
  return nonEmptyText(sub?.unavailableReason) === null;
}

function isMobileFallbackProviderEligible(provider: MobileFallbackProviderLike): boolean {
  return (
    provider.enabled &&
    provider.installed !== false &&
    provider.availability !== "unavailable" &&
    provider.status !== "disabled" &&
    provider.status !== "error" &&
    provider.auth?.status !== "unauthenticated" &&
    provider.models.some((model) => isMobileModelAvailableOnProvider(model, provider))
  );
}

function effectiveMobileModelFallbackChain(
  configured: Readonly<Record<string, ReadonlyArray<string>>> | null | undefined,
  sourceModel: string,
): ReadonlyArray<string> {
  if (configured && Object.hasOwn(configured, sourceModel)) {
    return configured[sourceModel] ?? [];
  }
  return DEFAULT_MODEL_FALLBACK_CHAINS[sourceModel] ?? [];
}

function expandMobileModelFallbackChain(
  configured: Readonly<Record<string, ReadonlyArray<string>>> | null | undefined,
  sourceModel: string,
): ReadonlyArray<string> {
  const visited = new Set<string>([sourceModel]);
  const pending = [...effectiveMobileModelFallbackChain(configured, sourceModel)];
  const ordered: string[] = [];
  for (let i = 0; i < pending.length; i += 1) {
    const candidate = nonEmptyText(pending[i]);
    if (candidate === null || visited.has(candidate)) continue;
    visited.add(candidate);
    ordered.push(candidate);
    pending.push(...effectiveMobileModelFallbackChain(configured, candidate));
  }
  return ordered;
}

function orderMobileOtherEligibleProviders(
  eligibleProviders: ReadonlyArray<MobileFallbackProviderLike>,
  currentInstanceId: ProviderInstanceId,
  providerFallbackChains: Readonly<Record<string, ReadonlyArray<string>>> | null | undefined,
): ReadonlyArray<MobileFallbackProviderLike> {
  const byId = new Map<string, MobileFallbackProviderLike>();
  for (const provider of eligibleProviders) {
    if (provider.instanceId !== currentInstanceId) {
      byId.set(String(provider.instanceId), provider);
    }
  }
  const ordered: MobileFallbackProviderLike[] = [];
  const added = new Set<string>([String(currentInstanceId)]);
  if (providerFallbackChains) {
    const pending = [...(providerFallbackChains[String(currentInstanceId)] ?? [])];
    const visited = new Set<string>([String(currentInstanceId)]);
    for (let i = 0; i < pending.length; i += 1) {
      const targetId = nonEmptyText(pending[i]);
      if (targetId === null || visited.has(targetId)) continue;
      visited.add(targetId);
      const match = byId.get(targetId);
      if (match && !added.has(targetId)) {
        added.add(targetId);
        ordered.push(match);
      }
      pending.push(...(providerFallbackChains[targetId] ?? []));
    }
  }
  for (const provider of eligibleProviders) {
    const id = String(provider.instanceId);
    if (!added.has(id)) {
      added.add(id);
      ordered.push(provider);
    }
  }
  return ordered;
}

function buildMobileFallbackModelSelection(
  current: ModelSelection,
  currentProvider: MobileFallbackProviderLike | null,
  targetProvider: MobileFallbackProviderLike,
  targetModel: MobileFallbackProviderModelLike,
): ModelSelection {
  if (!current.options || current.options.length === 0) {
    return { instanceId: targetProvider.instanceId, model: targetModel.slug };
  }
  const descriptors = targetModel.capabilities?.optionDescriptors;
  if (!descriptors) {
    const sameDriverOrInstance =
      targetProvider.instanceId === current.instanceId ||
      (currentProvider?.driver !== undefined &&
        targetProvider.driver !== undefined &&
        currentProvider.driver === targetProvider.driver);
    return sameDriverOrInstance
      ? {
          instanceId: targetProvider.instanceId,
          model: targetModel.slug,
          options: [...current.options],
        }
      : { instanceId: targetProvider.instanceId, model: targetModel.slug };
  }
  const byId = new Map(descriptors.map((descriptor) => [descriptor.id, descriptor]));
  const compatible = current.options.filter((option) => {
    const descriptor = byId.get(option.id);
    if (!descriptor) return false;
    if (descriptor.type === "boolean") return typeof option.value === "boolean";
    return (
      typeof option.value === "string" &&
      (descriptor.options?.some((choice) => choice.id === option.value) ?? false)
    );
  });
  return compatible.length > 0
    ? { instanceId: targetProvider.instanceId, model: targetModel.slug, options: compatible }
    : { instanceId: targetProvider.instanceId, model: targetModel.slug };
}

function makeMobileFallbackCandidate(
  current: ModelSelection,
  currentProvider: MobileFallbackProviderLike | null,
  targetProvider: MobileFallbackProviderLike,
  targetModel: MobileFallbackProviderModelLike,
): MobileFallbackModelCandidate {
  const label = nonEmptyText(targetModel.name) ?? targetModel.slug;
  const providerLabel =
    nonEmptyText(targetProvider.displayName) ??
    nonEmptyText(targetProvider.driver) ??
    String(targetProvider.instanceId);
  return {
    instanceId: targetProvider.instanceId,
    model: targetModel.slug,
    label,
    providerLabel,
    selection: buildMobileFallbackModelSelection(
      current,
      currentProvider,
      targetProvider,
      targetModel,
    ),
  };
}

function findMobileModelSlugInProviders(
  providers: ReadonlyArray<MobileFallbackProviderLike>,
  slug: string,
  current: ModelSelection,
  currentProvider: MobileFallbackProviderLike | null,
): MobileFallbackModelCandidate | null {
  for (const provider of providers) {
    const found = provider.models.find(
      (model) => model.slug === slug && isMobileModelAvailableOnProvider(model, provider),
    );
    if (found) {
      return makeMobileFallbackCandidate(current, currentProvider, provider, found);
    }
  }
  return null;
}

function pickMobileProviderFallbackModel(
  provider: MobileFallbackProviderLike,
  excludedSlug: string | null,
): MobileFallbackProviderModelLike | null {
  const available = provider.models.filter((model) =>
    isMobileModelAvailableOnProvider(model, provider),
  );
  const pool =
    excludedSlug === null ? available : available.filter((model) => model.slug !== excludedSlug);
  if (pool.length === 0) return null;
  return pool.find((model) => model.isDefault === true) ?? pool[0] ?? null;
}

export function resolveMobileFallbackModelCandidate(
  input: ResolveMobileFallbackModelCandidateInput,
): MobileFallbackModelCandidate | null {
  const current = input.currentModelSelection;
  const providers = input.providers;
  if (!current || !providers || providers.length === 0) return null;

  const currentProvider =
    providers.find((provider) => provider.instanceId === current.instanceId) ?? null;
  const eligibleProviders = providers.filter(isMobileFallbackProviderEligible);
  if (eligibleProviders.length === 0) return null;

  const sameProvider =
    eligibleProviders.find((provider) => provider.instanceId === current.instanceId) ?? null;
  const otherProviders = orderMobileOtherEligibleProviders(
    eligibleProviders,
    current.instanceId,
    input.providerFallbackChains,
  );
  const chain = expandMobileModelFallbackChain(input.modelFallbackChains, current.model);
  const preferCrossProvider = isMobileProviderLevelFailure(input.failure);

  if (preferCrossProvider) {
    for (const slug of chain) {
      const match = findMobileModelSlugInProviders(otherProviders, slug, current, currentProvider);
      if (match) return match;
    }
    for (const provider of otherProviders) {
      const alt = pickMobileProviderFallbackModel(provider, current.model);
      if (alt) return makeMobileFallbackCandidate(current, currentProvider, provider, alt);
    }
    for (const provider of otherProviders) {
      const alt = pickMobileProviderFallbackModel(provider, null);
      if (alt) return makeMobileFallbackCandidate(current, currentProvider, provider, alt);
    }
    if (sameProvider) {
      for (const slug of chain) {
        const match = findMobileModelSlugInProviders(
          [sameProvider],
          slug,
          current,
          currentProvider,
        );
        if (match) return match;
      }
      const alt = pickMobileProviderFallbackModel(sameProvider, current.model);
      if (alt) return makeMobileFallbackCandidate(current, currentProvider, sameProvider, alt);
    }
    return null;
  }

  const orderedProviders = sameProvider ? [sameProvider, ...otherProviders] : otherProviders;
  for (const slug of chain) {
    const match = findMobileModelSlugInProviders(orderedProviders, slug, current, currentProvider);
    if (match) return match;
  }
  for (const provider of orderedProviders) {
    const alt = pickMobileProviderFallbackModel(provider, current.model);
    if (alt) return makeMobileFallbackCandidate(current, currentProvider, provider, alt);
  }
  for (const provider of otherProviders) {
    const alt = pickMobileProviderFallbackModel(provider, null);
    if (alt) return makeMobileFallbackCandidate(current, currentProvider, provider, alt);
  }
  return null;
}

export function formatMobileFallbackModelLabel(
  candidate: MobileFallbackModelCandidate | null | undefined,
  currentInstanceId?: ProviderInstanceId | null | undefined,
): string | null {
  if (!candidate) return null;
  if (
    currentInstanceId !== undefined &&
    currentInstanceId !== null &&
    candidate.instanceId !== currentInstanceId &&
    candidate.providerLabel.length > 0 &&
    candidate.providerLabel !== candidate.label
  ) {
    return `${candidate.providerLabel} · ${candidate.label}`;
  }
  return candidate.label;
}

function sanitizeMobileRetryAttachments(
  attachments: ReadonlyArray<ChatAttachment> | null | undefined,
): ChatAttachment[] {
  if (!attachments || attachments.length === 0) return [];
  const cleaned: ChatAttachment[] = [];
  for (const attachment of attachments) {
    if (!attachment.id || !attachment.name || !attachment.mimeType) continue;
    if (attachment.type === "image") {
      cleaned.push({
        type: "image",
        id: attachment.id,
        name: attachment.name,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes,
        ...("source" in attachment && attachment.source !== undefined
          ? { source: attachment.source }
          : {}),
      });
    } else if (attachment.type === "file") {
      cleaned.push({
        type: "file",
        id: attachment.id,
        name: attachment.name,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes,
        ...("source" in attachment && attachment.source !== undefined
          ? { source: attachment.source }
          : {}),
      });
    } else {
      cleaned.push({
        type: attachment.type,
        id: attachment.id,
        name: attachment.name,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes,
      });
    }
  }
  return cleaned;
}

function sanitizeMobileRetryContext(
  context: OrchestrationMessageContext | null | undefined,
): OrchestrationMessageContext | undefined {
  if (!context || context.records.length === 0) return undefined;
  return {
    version: context.version,
    records: [...context.records],
  };
}

function hasMobileRetryableUserContent(
  message: MobileRetryableUserMessageLike | null | undefined,
): boolean {
  if (!message || message.role !== "user") return false;
  if (message.text.trim().length > 0) return true;
  if (sanitizeMobileRetryAttachments(message.attachments).length > 0) return true;
  return (message.context?.records.length ?? 0) > 0;
}

export function findMobileRetrySourceUserMessage<T extends MobileRetryableUserMessageLike>(
  messages: ReadonlyArray<T>,
  runs?: ReadonlyArray<MobileFailureRetryRunLike> | null | undefined,
): T | null {
  if (runs && runs.length > 0) {
    let latestExecuted: MobileFailureRetryRunLike | null = null;
    for (const run of runs) {
      if (run.status === "queued") continue;
      if (latestExecuted === null || (run.ordinal ?? 0) >= (latestExecuted.ordinal ?? 0)) {
        latestExecuted = run;
      }
    }
    if (
      latestExecuted &&
      (latestExecuted.status === "failed" || latestExecuted.status === "interrupted")
    ) {
      const runsById = new Map(runs.map((run) => [run.id, run]));
      const seenRunIds = new Set<string>();
      let cursor: MobileFailureRetryRunLike | undefined = latestExecuted;
      while (cursor && !seenRunIds.has(cursor.id)) {
        seenRunIds.add(cursor.id);
        if (cursor.userMessageId) {
          const matched = messages.find(
            (message) => message.role === "user" && message.id === cursor?.userMessageId,
          );
          if (matched && hasMobileRetryableUserContent(matched)) {
            return matched;
          }
        }
        const parentRunId: string | null | undefined =
          cursor.manualContinuationOfRunId ?? cursor.providerFallbackOfRunId;
        cursor = parentRunId ? runsById.get(parentRunId) : undefined;
      }
    }
  }

  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (message && hasMobileRetryableUserContent(message)) {
      return message;
    }
  }
  return null;
}

export function buildMobileFailureRetryTurnInput(
  args: BuildMobileFailureRetryTurnInputArgs,
): MobileFailureRetryTurnInput {
  if (args.canResume && args.resumableRunId) {
    return {
      creationSource: "mobile",
      threadId: args.threadId,
      manualContinuationOfRunId: args.resumableRunId,
      ...(args.modelSelection ? { modelSelection: args.modelSelection } : {}),
      message: {
        messageId: args.messageId,
        role: "user",
        text: "",
        attachments: [],
      },
      runtimeMode: args.runtimeMode,
      interactionMode: args.interactionMode,
      dispatchMode: "start",
    };
  }

  const attachments = sanitizeMobileRetryAttachments(args.sourceUserMessage?.attachments);
  const context = sanitizeMobileRetryContext(args.sourceUserMessage?.context);
  const trimmedText = args.sourceUserMessage?.text.trim() ?? "";
  const hasPreservedContent =
    trimmedText.length > 0 || attachments.length > 0 || context !== undefined;

  return {
    creationSource: "mobile",
    threadId: args.threadId,
    ...(args.modelSelection ? { modelSelection: args.modelSelection } : {}),
    message: {
      messageId: args.messageId,
      role: "user",
      text: hasPreservedContent ? trimmedText : args.fallbackText,
      attachments,
      ...(context ? { context } : {}),
    },
    runtimeMode: args.runtimeMode,
    interactionMode: args.interactionMode,
    dispatchMode: "start",
  };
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
