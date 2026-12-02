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
  diagnoseThreadFailure,
  formatFallbackModelSuggestionHint,
  getFailureCategoryLabels,
  getFailureDiagnosticUiCopy,
  resolveFailureDiagnosticLocale,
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
  KeyRoundIcon,
  Minimize2Icon,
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
import { readUiLocale } from "../i18n";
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
  readonly onCompactContext?: (() => void) | undefined;
  readonly onReauthenticate?: (() => void) | undefined;
}

export interface FailureDiagnosticCardProps extends FailureDiagnosticActionCallbacks {
  readonly errorMessage?: string | null | undefined;
  readonly errorClass?: string | null | undefined;
  readonly errorCode?: string | null | undefined;
  readonly failure?: ExtractedThreadFailure | null | undefined;
  readonly diagnosis?: ThreadFailureDiagnosis | null | undefined;
  readonly locale?: string | null | undefined;
  readonly fallbackModelLabel?: string | null | undefined;
  readonly busyAction?: ThreadFailureActionKind | null | undefined;
  readonly compactingContext?: boolean | undefined;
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

export interface WebFallbackModelOptionDescriptorLike {
  readonly id: string;
  readonly type: string;
  readonly options?: ReadonlyArray<{ readonly id: string }> | undefined;
}

export interface WebFallbackProviderModelLike {
  readonly slug: string;
  readonly name: string;
  readonly subProvider?: string | undefined;
  readonly isDefault?: boolean | undefined;
  readonly capabilities?:
    | {
        readonly optionDescriptors?:
          | ReadonlyArray<WebFallbackModelOptionDescriptorLike>
          | undefined;
      }
    | null
    | undefined;
}

export interface WebFallbackProviderLike {
  readonly instanceId: ProviderInstanceId;
  readonly driver?: string | undefined;
  readonly displayName?: string | undefined;
  readonly enabled: boolean;
  readonly installed?: boolean | undefined;
  readonly status?: string | undefined;
  readonly availability?: "available" | "unavailable" | undefined;
  readonly auth?: { readonly status?: string | undefined } | undefined;
  readonly models: ReadonlyArray<WebFallbackProviderModelLike>;
  readonly subProviders?:
    | ReadonlyArray<{
        readonly name: string;
        readonly unavailableReason?: string | undefined;
      }>
    | undefined;
}

export interface WebFallbackFailureSignalLike {
  readonly errorMessage?: string | null | undefined;
  readonly errorClass?: string | null | undefined;
  readonly errorCode?: string | null | undefined;
}

export interface ResolveWebFallbackModelCandidateInput {
  readonly currentModelSelection: ModelSelection | null | undefined;
  readonly providers: ReadonlyArray<WebFallbackProviderLike> | null | undefined;
  readonly modelFallbackChains?: Readonly<Record<string, ReadonlyArray<string>>> | null | undefined;
  readonly providerFallbackChains?:
    | Readonly<Record<string, ReadonlyArray<string>>>
    | null
    | undefined;
  readonly failure?: WebFallbackFailureSignalLike | null | undefined;
}

export interface WebFallbackModelCandidate {
  readonly instanceId: ProviderInstanceId;
  readonly model: string;
  readonly label: string;
  readonly providerLabel: string;
  readonly selection: ModelSelection;
}

export interface WebRetryableUserMessageLike {
  readonly id?: MessageId | string | undefined;
  readonly role: string;
  readonly text: string;
  readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
  readonly context?: OrchestrationMessageContext | undefined;
}

export interface WebFailureRetryRunLike {
  readonly id: string;
  readonly status?: string | null | undefined;
  readonly ordinal?: number | null | undefined;
  readonly userMessageId?: MessageId | string | null | undefined;
  readonly manualContinuationOfRunId?: string | null | undefined;
  readonly providerFallbackOfRunId?: string | null | undefined;
}

export interface BuildWebFailureRetryTurnInputArgs {
  readonly threadId: ThreadId;
  readonly messageId: MessageId;
  readonly modelSelection?: ModelSelection | null | undefined;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode?: ProviderInteractionMode | null | undefined;
  readonly resumableRunId?: RunId | null | undefined;
  readonly canResume?: boolean | undefined;
  readonly sourceUserMessage?: WebRetryableUserMessageLike | null | undefined;
  readonly fallbackText: string;
}

export interface WebFailureRetryTurnInput {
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

function nonEmptyText(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isProviderLevelFailure(failure: WebFallbackFailureSignalLike | null | undefined): boolean {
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

function isModelAvailableOnProvider(
  model: WebFallbackProviderModelLike,
  provider: WebFallbackProviderLike,
): boolean {
  if (!model.subProvider || !provider.subProviders || provider.subProviders.length === 0) {
    return true;
  }
  const sub = provider.subProviders.find((entry) => entry.name === model.subProvider);
  return nonEmptyText(sub?.unavailableReason) === null;
}

function isFallbackProviderEligible(provider: WebFallbackProviderLike): boolean {
  return (
    provider.enabled &&
    provider.installed !== false &&
    provider.availability !== "unavailable" &&
    provider.status !== "disabled" &&
    provider.status !== "error" &&
    provider.auth?.status !== "unauthenticated" &&
    provider.models.some((model) => isModelAvailableOnProvider(model, provider))
  );
}

function effectiveModelFallbackChain(
  configured: Readonly<Record<string, ReadonlyArray<string>>> | null | undefined,
  sourceModel: string,
): ReadonlyArray<string> {
  if (configured && Object.hasOwn(configured, sourceModel)) {
    return configured[sourceModel] ?? [];
  }
  return DEFAULT_MODEL_FALLBACK_CHAINS[sourceModel] ?? [];
}

function expandModelFallbackChain(
  configured: Readonly<Record<string, ReadonlyArray<string>>> | null | undefined,
  sourceModel: string,
): ReadonlyArray<string> {
  const visited = new Set<string>([sourceModel]);
  const pending = [...effectiveModelFallbackChain(configured, sourceModel)];
  const ordered: string[] = [];
  for (let i = 0; i < pending.length; i += 1) {
    const candidate = nonEmptyText(pending[i]);
    if (candidate === null || visited.has(candidate)) continue;
    visited.add(candidate);
    ordered.push(candidate);
    pending.push(...effectiveModelFallbackChain(configured, candidate));
  }
  return ordered;
}

function orderOtherEligibleProviders(
  eligibleProviders: ReadonlyArray<WebFallbackProviderLike>,
  currentInstanceId: ProviderInstanceId,
  providerFallbackChains: Readonly<Record<string, ReadonlyArray<string>>> | null | undefined,
): ReadonlyArray<WebFallbackProviderLike> {
  const byId = new Map<string, WebFallbackProviderLike>();
  for (const provider of eligibleProviders) {
    if (provider.instanceId !== currentInstanceId) {
      byId.set(String(provider.instanceId), provider);
    }
  }
  const ordered: WebFallbackProviderLike[] = [];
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

function buildFallbackModelSelection(
  current: ModelSelection,
  currentProvider: WebFallbackProviderLike | null,
  targetProvider: WebFallbackProviderLike,
  targetModel: WebFallbackProviderModelLike,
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

function makeWebFallbackCandidate(
  current: ModelSelection,
  currentProvider: WebFallbackProviderLike | null,
  targetProvider: WebFallbackProviderLike,
  targetModel: WebFallbackProviderModelLike,
): WebFallbackModelCandidate {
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
    selection: buildFallbackModelSelection(current, currentProvider, targetProvider, targetModel),
  };
}

function findModelSlugInProviders(
  providers: ReadonlyArray<WebFallbackProviderLike>,
  slug: string,
  current: ModelSelection,
  currentProvider: WebFallbackProviderLike | null,
): WebFallbackModelCandidate | null {
  for (const provider of providers) {
    const found = provider.models.find(
      (model) => model.slug === slug && isModelAvailableOnProvider(model, provider),
    );
    if (found) {
      return makeWebFallbackCandidate(current, currentProvider, provider, found);
    }
  }
  return null;
}

function pickProviderFallbackModel(
  provider: WebFallbackProviderLike,
  excludedSlug: string | null,
): WebFallbackProviderModelLike | null {
  const available = provider.models.filter((model) => isModelAvailableOnProvider(model, provider));
  const pool =
    excludedSlug === null ? available : available.filter((model) => model.slug !== excludedSlug);
  if (pool.length === 0) return null;
  return pool.find((model) => model.isDefault === true) ?? pool[0] ?? null;
}

export function resolveWebFallbackModelCandidate(
  input: ResolveWebFallbackModelCandidateInput,
): WebFallbackModelCandidate | null {
  const current = input.currentModelSelection;
  const providers = input.providers;
  if (!current || !providers || providers.length === 0) return null;

  const currentProvider =
    providers.find((provider) => provider.instanceId === current.instanceId) ?? null;
  const eligibleProviders = providers.filter(isFallbackProviderEligible);
  if (eligibleProviders.length === 0) return null;

  const sameProvider =
    eligibleProviders.find((provider) => provider.instanceId === current.instanceId) ?? null;
  const otherProviders = orderOtherEligibleProviders(
    eligibleProviders,
    current.instanceId,
    input.providerFallbackChains,
  );
  const chain = expandModelFallbackChain(input.modelFallbackChains, current.model);
  const preferCrossProvider = isProviderLevelFailure(input.failure);

  if (preferCrossProvider) {
    for (const slug of chain) {
      const match = findModelSlugInProviders(otherProviders, slug, current, currentProvider);
      if (match) return match;
    }
    for (const provider of otherProviders) {
      const alt = pickProviderFallbackModel(provider, current.model);
      if (alt) return makeWebFallbackCandidate(current, currentProvider, provider, alt);
    }
    for (const provider of otherProviders) {
      const alt = pickProviderFallbackModel(provider, null);
      if (alt) return makeWebFallbackCandidate(current, currentProvider, provider, alt);
    }
    if (sameProvider) {
      for (const slug of chain) {
        const match = findModelSlugInProviders([sameProvider], slug, current, currentProvider);
        if (match) return match;
      }
      const alt = pickProviderFallbackModel(sameProvider, current.model);
      if (alt) return makeWebFallbackCandidate(current, currentProvider, sameProvider, alt);
    }
    return null;
  }

  const orderedProviders = sameProvider ? [sameProvider, ...otherProviders] : otherProviders;
  for (const slug of chain) {
    const match = findModelSlugInProviders(orderedProviders, slug, current, currentProvider);
    if (match) return match;
  }
  for (const provider of orderedProviders) {
    const alt = pickProviderFallbackModel(provider, current.model);
    if (alt) return makeWebFallbackCandidate(current, currentProvider, provider, alt);
  }
  for (const provider of otherProviders) {
    const alt = pickProviderFallbackModel(provider, null);
    if (alt) return makeWebFallbackCandidate(current, currentProvider, provider, alt);
  }
  return null;
}

export function formatWebFallbackModelLabel(
  candidate: WebFallbackModelCandidate | null | undefined,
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

function sanitizeRetryAttachments(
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

function sanitizeRetryContext(
  context: OrchestrationMessageContext | null | undefined,
): OrchestrationMessageContext | undefined {
  if (!context || context.records.length === 0) return undefined;
  return {
    version: context.version,
    records: [...context.records],
  };
}

function hasRetryableUserContent(message: WebRetryableUserMessageLike | null | undefined): boolean {
  if (!message || message.role !== "user") return false;
  if (message.text.trim().length > 0) return true;
  if (sanitizeRetryAttachments(message.attachments).length > 0) return true;
  return (message.context?.records.length ?? 0) > 0;
}

export function findWebRetrySourceUserMessage<T extends WebRetryableUserMessageLike>(
  messages: ReadonlyArray<T>,
  runs?: ReadonlyArray<WebFailureRetryRunLike> | null | undefined,
): T | null {
  if (runs && runs.length > 0) {
    let latestExecuted: WebFailureRetryRunLike | null = null;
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
      let cursor: WebFailureRetryRunLike | undefined = latestExecuted;
      while (cursor && !seenRunIds.has(cursor.id)) {
        seenRunIds.add(cursor.id);
        if (cursor.userMessageId) {
          const matched = messages.find(
            (message) => message.role === "user" && message.id === cursor?.userMessageId,
          );
          if (matched && hasRetryableUserContent(matched)) {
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
    if (message && hasRetryableUserContent(message)) {
      return message;
    }
  }
  return null;
}

export function buildWebFailureRetryTurnInput(
  args: BuildWebFailureRetryTurnInputArgs,
): WebFailureRetryTurnInput {
  const interactionMode: ProviderInteractionMode = args.interactionMode ?? "default";
  if (args.canResume && args.resumableRunId) {
    return {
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
      interactionMode,
      dispatchMode: "start",
    };
  }

  const attachments = sanitizeRetryAttachments(args.sourceUserMessage?.attachments);
  const context = sanitizeRetryContext(args.sourceUserMessage?.context);
  const trimmedText = args.sourceUserMessage?.text.trim() ?? "";
  const hasPreservedContent =
    trimmedText.length > 0 || attachments.length > 0 || context !== undefined;

  return {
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
    interactionMode,
    dispatchMode: "start",
  };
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
    | "locale"
    | "busyAction"
    | "compactingContext"
    | "onSwitchFallbackModel"
    | "onRetry"
    | "onRestoreCheckpoint"
    | "onOpenLogs"
    | "onAdjustPermissions"
    | "onCompactContext"
    | "onReauthenticate"
  >,
): WebFailureDiagnosticViewModel | null {
  const effectiveErrorMessage = props.failure?.errorMessage ?? props.errorMessage;
  const effectiveErrorClass = props.failure?.errorClass ?? props.errorClass;
  const effectiveErrorCode = props.failure?.errorCode ?? props.errorCode;
  const effectiveLocale = props.locale ?? (typeof document !== "undefined" ? readUiLocale() : "zh");

  const diagnosis =
    props.diagnosis ??
    diagnoseThreadFailure({
      errorMessage: effectiveErrorMessage,
      errorClass: effectiveErrorClass,
      errorCode: effectiveErrorCode,
      locale: effectiveLocale,
      hasFallbackModel: Boolean(props.onSwitchFallbackModel),
      canRetry: Boolean(props.onRetry),
      canRestoreCheckpoint: Boolean(props.onRestoreCheckpoint),
      hasLogs: Boolean(props.onOpenLogs),
      canAdjustPermissions: Boolean(props.onAdjustPermissions),
    });

  if (diagnosis === null) {
    return null;
  }

  const anyBusy =
    (props.busyAction !== null && props.busyAction !== undefined) ||
    props.compactingContext === true;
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

  const hasGuidedPrimary =
    (diagnosis.category === "context_overflow" && Boolean(props.onCompactContext)) ||
    (diagnosis.category === "auth_expired" && Boolean(props.onReauthenticate));

  const actions: WebFailureDiagnosticActionButton[] = boundActions.map((action, index) => {
    const primary = !hasGuidedPrimary && index === 0;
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

  const categoryLabels = getFailureCategoryLabels(effectiveLocale);

  return {
    diagnosis,
    categoryBadgeLabel: categoryLabels[diagnosis.category],
    actions,
  };
}

function renderCategoryIcon(category: ThreadFailureCategory) {
  switch (category) {
    case "context_overflow":
      return <Minimize2Icon aria-hidden="true" className="size-4" />;
    case "auth_expired":
      return <KeyRoundIcon aria-hidden="true" className="size-4" />;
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

/* oxlint-disable t3code/no-hardcoded-ui-han, t3code/no-untranslated-copy -- self-contained zh/en action labels for context_overflow and auth_expired quick recovery */
function formatGuidedRecoveryLabel(
  kind: "compact" | "reauth",
  locale: "zh" | "en",
  compacting: boolean,
): string {
  if (kind === "compact") {
    if (compacting) return locale === "zh" ? "正在发送 /compact…" : "Sending /compact…";
    return locale === "zh" ? "一键 /compact 压缩" : "Compact now (/compact)";
  }
  return locale === "zh" ? "重新登录 / 更新密钥" : "Sign in / Update credentials";
}
/* oxlint-enable t3code/no-hardcoded-ui-han, t3code/no-untranslated-copy */

export function FailureDiagnosticCard(props: FailureDiagnosticCardProps) {
  const [detailsOpen, setDetailsOpen] = useState(props.defaultDetailsOpen === true);
  const [copied, setCopied] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears temporary copied confirmation timer on unmount or re-copy
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const effectiveLocale = props.locale ?? (typeof document !== "undefined" ? readUiLocale() : "zh");
  const normalizedLocale = resolveFailureDiagnosticLocale(effectiveLocale);
  const uiCopy = getFailureDiagnosticUiCopy(effectiveLocale);

  const viewModel = resolveWebFailureDiagnosticViewModel({
    ...props,
    locale: effectiveLocale,
  });
  if (viewModel === null) {
    return null;
  }

  const { diagnosis, categoryBadgeLabel, actions } = viewModel;
  const isWarning = diagnosis.severity === "warning";
  const hasFallbackButton = actions.some((action) => action.kind === "switch_fallback_model");
  const fallbackModelLabel = nonEmptyText(props.fallbackModelLabel);
  const anyBusy =
    (props.busyAction !== null && props.busyAction !== undefined) ||
    props.compactingContext === true;
  const showCompactAction =
    diagnosis.category === "context_overflow" && typeof props.onCompactContext === "function";
  const showReauthAction =
    diagnosis.category === "auth_expired" && typeof props.onReauthenticate === "function";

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
        "rounded-xl border px-3.5 py-3 shadow-xs",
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
                aria-label={uiCopy.dismissLabel}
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
                ? formatFallbackModelSuggestionHint(fallbackModelLabel, effectiveLocale)
                : null}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            {showCompactAction ? (
              <Button
                size="xs"
                variant="warning-outline"
                disabled={anyBusy}
                data-failure-action="compact_context"
                onClick={props.onCompactContext}
              >
                <Minimize2Icon aria-hidden="true" />
                <span>
                  {formatGuidedRecoveryLabel(
                    "compact",
                    normalizedLocale,
                    props.compactingContext === true,
                  )}
                </span>
              </Button>
            ) : null}
            {showReauthAction ? (
              <Button
                size="xs"
                variant="default"
                disabled={anyBusy}
                data-failure-action="reauthenticate"
                onClick={props.onReauthenticate}
              >
                <KeyRoundIcon aria-hidden="true" />
                <span>{formatGuidedRecoveryLabel("reauth", normalizedLocale, false)}</span>
              </Button>
            ) : null}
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
                <span>{detailsOpen ? uiCopy.hideRawDetails : uiCopy.showRawDetails}</span>
              </Button>
            ) : null}
          </div>

          {detailsOpen && diagnosis.rawDetails.length > 0 ? (
            <div className="space-y-1.5 rounded-lg border border-border/70 bg-background/75 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-2xs font-medium text-muted-foreground">
                  {uiCopy.rawDetailsHeading}
                </span>
                <Button size="xs" variant="ghost-muted" onClick={handleCopyRawDetails}>
                  {copied ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
                  <span>{copied ? uiCopy.copiedRawDetails : uiCopy.copyRawDetails}</span>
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
