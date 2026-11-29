import type { ModelSelection, ProviderInstanceId, RunId, ServerProvider } from "@t3tools/contracts";
import { useLocale } from "gt-react";
import { ArrowRightLeftIcon, RotateCcwIcon } from "lucide-react";
import { useState } from "react";

import { ComposerBanner } from "../components/chat/ComposerBanner";
import type { ComposerBannerStackItem } from "../components/chat/ComposerBannerStack";
import { Button } from "../components/ui/button";
import { isChineseLocale } from "../i18n/customLocale";

export type ModelFallbackReason = "model_capacity" | "usage_limit" | "provider_fallback";

export interface ModelFallbackNotice {
  readonly id: string;
  readonly fromModel: string;
  readonly toModel: string;
  readonly fromInstanceId: ProviderInstanceId | null;
  readonly toInstanceId: ProviderInstanceId | null;
  readonly fromSelection: ModelSelection | null;
  readonly reason: ModelFallbackReason;
  readonly rawMessage?: string | undefined;
}

export interface ModelFallbackRunLike {
  readonly id: RunId | string;
  readonly ordinal: number;
  readonly status?: string | undefined;
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelSelection: ModelSelection;
  readonly providerFallbackOfRunId?: RunId | string | undefined;
}

export interface ModelFallbackTurnItemLike {
  readonly id?: string | undefined;
  readonly type: string;
  readonly runId?: RunId | string | null | undefined;
  readonly ordinal?: number | undefined;
  readonly message?: string | undefined;
}

export interface ModelFallbackMessageLike {
  readonly id: string;
  readonly role?: string | undefined;
  readonly text?: string | undefined;
  readonly message?: string | undefined;
}

export interface ExtractLatestModelFallbackInput {
  readonly runs?: ReadonlyArray<ModelFallbackRunLike> | undefined;
  readonly turnItems?: ReadonlyArray<ModelFallbackTurnItemLike> | undefined;
  readonly messages?: ReadonlyArray<ModelFallbackMessageLike> | undefined;
  readonly currentModelSelection?: ModelSelection | null | undefined;
}

export interface ParsedModelFallbackNoticeMessage {
  readonly fromModel: string;
  readonly toModel: string;
  readonly reason: ModelFallbackReason;
}

/* oxlint-disable t3code/no-hardcoded-ui-han, t3code/no-untranslated-copy -- parses server-authored Chinese fallback notices and keeps zh-CN/en banner copy self-contained */
const CAPACITY_MODEL_SWITCH_RE =
  /^.+?\s*当前满载或限流，已从\s+([^\s，。]+)\s+自动切换到\s+([^\s，。]+)[。.]?$/;
const CROSS_PROVIDER_MODEL_SWITCH_RE =
  /^已从\s+.+?[（(]([^()（）]+)[）)]\s*自动切换到\s+.+?[（(]([^()（）]+)[）)][。.]?$/;
const SIMPLE_MODEL_SWITCH_RE = /^已从\s+([^\s，。]+)\s+自动切换到\s+([^\s，。]+)[。.]?$/;
const CAPACITY_HINT_RE = /满载|限流|capacity|overloaded|rate[\s_-]*limit|429|cooldown/i;
const QUOTA_HINT_RE = /额度|quota|usage[\s_-]*limit/i;
const MODEL_SLUG_LIKE_RE = /^[a-z0-9][a-z0-9._:/-]*$/i;

const BANNER_ZH_CN = {
  switchedTitle: "已从 {from} 自动切换到 {to}",
  capacityDetail: "原模型当前满载或限流",
  quotaDetail: "原通道额度已用完",
  fallbackDetail: "已自动切换到备用模型",
  switchBack: "一键切回原模型",
  dismiss: "关闭模型切换提示",
} as const;

const BANNER_EN = {
  switchedTitle: "Switched from {from} to {to}",
  capacityDetail: "Original model was at capacity or rate-limited",
  quotaDetail: "Original provider reached its quota limit",
  fallbackDetail: "Automatically switched to backup model",
  switchBack: "Switch back",
  dismiss: "Dismiss model fallback notice",
} as const;
/* oxlint-enable t3code/no-hardcoded-ui-han, t3code/no-untranslated-copy */

function interpolate(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, name: string) =>
    Object.hasOwn(values, name) ? values[name]! : match,
  );
}

export function parseModelFallbackNoticeMessage(
  message: string,
): ParsedModelFallbackNoticeMessage | null {
  const trimmed = message.trim();
  if (!trimmed) return null;

  const capacityMatch = CAPACITY_MODEL_SWITCH_RE.exec(trimmed);
  if (capacityMatch?.[1] && capacityMatch[2] && capacityMatch[1] !== capacityMatch[2]) {
    return {
      fromModel: capacityMatch[1].trim(),
      toModel: capacityMatch[2].trim(),
      reason: "model_capacity",
    };
  }

  const crossMatch = CROSS_PROVIDER_MODEL_SWITCH_RE.exec(trimmed);
  if (crossMatch?.[1] && crossMatch[2] && crossMatch[1].trim() !== crossMatch[2].trim()) {
    return {
      fromModel: crossMatch[1].trim(),
      toModel: crossMatch[2].trim(),
      reason: QUOTA_HINT_RE.test(trimmed) ? "usage_limit" : "provider_fallback",
    };
  }

  const simpleMatch = SIMPLE_MODEL_SWITCH_RE.exec(trimmed);
  if (
    simpleMatch?.[1] &&
    simpleMatch[2] &&
    simpleMatch[1] !== simpleMatch[2] &&
    MODEL_SLUG_LIKE_RE.test(simpleMatch[1]) &&
    MODEL_SLUG_LIKE_RE.test(simpleMatch[2])
  ) {
    return {
      fromModel: simpleMatch[1],
      toModel: simpleMatch[2],
      reason: "provider_fallback",
    };
  }

  return null;
}

function inferReasonFromRun(
  rootRun: ModelFallbackRunLike,
  latestRun: ModelFallbackRunLike,
  noticeMessage: string | undefined,
): ModelFallbackReason {
  if (noticeMessage && CAPACITY_HINT_RE.test(noticeMessage)) return "model_capacity";
  if (noticeMessage && QUOTA_HINT_RE.test(noticeMessage)) return "usage_limit";
  if (rootRun.providerInstanceId === latestRun.providerInstanceId) return "model_capacity";
  return "provider_fallback";
}

function findRootRun(
  latestRun: ModelFallbackRunLike,
  runById: ReadonlyMap<string, ModelFallbackRunLike>,
): ModelFallbackRunLike {
  const seen = new Set<string>();
  let current = latestRun;
  while (current.providerFallbackOfRunId !== undefined && !seen.has(String(current.id))) {
    seen.add(String(current.id));
    const previous = runById.get(String(current.providerFallbackOfRunId));
    if (!previous) break;
    current = previous;
  }
  return current;
}

export function extractLatestModelFallbackNotice(
  input: ExtractLatestModelFallbackInput,
): ModelFallbackNotice | null {
  const { runs, turnItems, messages, currentModelSelection } = input;

  if (runs && runs.length > 0) {
    const runById = new Map<string, ModelFallbackRunLike>();
    let latestRun: ModelFallbackRunLike | null = null;
    for (const run of runs) {
      runById.set(String(run.id), run);
      if (run.status === "queued") continue;
      if (latestRun === null || run.ordinal > latestRun.ordinal) {
        latestRun = run;
      }
    }
    if (latestRun === null || latestRun.providerFallbackOfRunId === undefined) {
      return null;
    }
    const rootRun = findRootRun(latestRun, runById);
    const fromModel = rootRun.modelSelection.model;
    const toModel = latestRun.modelSelection.model;
    if (fromModel === toModel) {
      return null;
    }
    const matchedNotice = turnItems?.find(
      (item) => item.type === "system_notice" && String(item.runId ?? "") === String(latestRun.id),
    );
    const rawMessage = matchedNotice?.message;
    return {
      id: `model-fallback:run:${latestRun.id}`,
      fromModel,
      toModel,
      fromInstanceId: rootRun.providerInstanceId,
      toInstanceId: latestRun.providerInstanceId,
      fromSelection: rootRun.modelSelection,
      reason: inferReasonFromRun(rootRun, latestRun, rawMessage),
      ...(rawMessage ? { rawMessage } : {}),
    };
  }

  if (turnItems && turnItems.length > 0) {
    for (let i = turnItems.length - 1; i >= 0; i--) {
      const item = turnItems[i];
      if (!item || item.type !== "system_notice" || !item.message) continue;
      const parsed = parseModelFallbackNoticeMessage(item.message);
      if (!parsed) continue;
      const instanceId = currentModelSelection?.instanceId ?? null;
      return {
        id: item.id
          ? `model-fallback:item:${item.id}`
          : `model-fallback:item:${i}:${parsed.fromModel}:${parsed.toModel}`,
        fromModel: parsed.fromModel,
        toModel: parsed.toModel,
        fromInstanceId: instanceId,
        toInstanceId: instanceId,
        fromSelection:
          currentModelSelection === null || currentModelSelection === undefined
            ? null
            : {
                ...currentModelSelection,
                model: parsed.fromModel,
              },
        reason: parsed.reason,
        rawMessage: item.message,
      };
    }
  }

  if (messages && messages.length > 0) {
    for (let i = messages.length - 1; i >= 0; i--) {
      const message = messages[i];
      const text = message?.message ?? message?.text;
      if (!message || !text) continue;
      const parsed = parseModelFallbackNoticeMessage(text);
      if (!parsed) continue;
      const instanceId = currentModelSelection?.instanceId ?? null;
      return {
        id: `model-fallback:msg:${message.id}`,
        fromModel: parsed.fromModel,
        toModel: parsed.toModel,
        fromInstanceId: instanceId,
        toInstanceId: instanceId,
        fromSelection:
          currentModelSelection === null || currentModelSelection === undefined
            ? null
            : {
                ...currentModelSelection,
                model: parsed.fromModel,
              },
        reason: parsed.reason,
        rawMessage: text,
      };
    }
  }

  return null;
}

export function isModelFallbackBannerActive(
  notice: ModelFallbackNotice | null,
  currentModelSelection?: ModelSelection | null,
  dismissedNoticeId?: string | null,
): notice is ModelFallbackNotice {
  if (notice === null) return false;
  if (
    dismissedNoticeId !== null &&
    dismissedNoticeId !== undefined &&
    dismissedNoticeId === notice.id
  ) {
    return false;
  }
  if (currentModelSelection !== null && currentModelSelection !== undefined) {
    if (currentModelSelection.model !== notice.toModel) return false;
    if (notice.toInstanceId !== null && currentModelSelection.instanceId !== notice.toInstanceId) {
      return false;
    }
  }
  return true;
}

function resolveModelFallbackDisplayName(
  slug: string,
  providers?: ReadonlyArray<ServerProvider>,
  preferredInstanceId?: ProviderInstanceId | null,
): string {
  if (!providers || providers.length === 0) return slug;
  if (preferredInstanceId) {
    const preferred = providers.find((provider) => provider.instanceId === preferredInstanceId);
    const match = preferred?.models.find((model) => model.slug === slug);
    if (match?.name?.trim()) return match.name.trim();
  }
  for (const provider of providers) {
    const match = provider.models.find((model) => model.slug === slug);
    if (match?.name?.trim()) return match.name.trim();
  }
  return slug;
}

export function formatModelFallbackBannerCopy(
  notice: ModelFallbackNotice,
  options?: {
    readonly locale?: string | undefined;
    readonly providers?: ReadonlyArray<ServerProvider> | undefined;
  },
): {
  readonly title: string;
  readonly detail: string;
  readonly switchBackLabel: string;
  readonly dismissLabel: string;
} {
  const dict = isChineseLocale(options?.locale ?? "zh-CN") ? BANNER_ZH_CN : BANNER_EN;
  const from = resolveModelFallbackDisplayName(
    notice.fromModel,
    options?.providers,
    notice.fromInstanceId,
  );
  const to = resolveModelFallbackDisplayName(
    notice.toModel,
    options?.providers,
    notice.toInstanceId,
  );
  const detail =
    notice.reason === "model_capacity"
      ? dict.capacityDetail
      : notice.reason === "usage_limit"
        ? dict.quotaDetail
        : dict.fallbackDetail;
  return {
    title: interpolate(dict.switchedTitle, { from, to }),
    detail,
    switchBackLabel: dict.switchBack,
    dismissLabel: dict.dismiss,
  };
}

export interface ModelFallbackBannerProps extends ExtractLatestModelFallbackInput {
  readonly providers?: ReadonlyArray<ServerProvider> | undefined;
  readonly onSwitchBack: (fromSelection: ModelSelection, notice: ModelFallbackNotice) => void;
  readonly onDismiss?: ((noticeId: string) => void) | undefined;
  readonly detached?: boolean | undefined;
  readonly className?: string | undefined;
}

export function buildModelFallbackBannerStackItem(input: {
  readonly notice: ModelFallbackNotice;
  readonly locale?: string | undefined;
  readonly providers?: ReadonlyArray<ServerProvider> | undefined;
  readonly onSwitchBack: (fromSelection: ModelSelection, notice: ModelFallbackNotice) => void;
  readonly onDismiss: (noticeId: string) => void;
}): ComposerBannerStackItem {
  const copy = formatModelFallbackBannerCopy(input.notice, {
    locale: input.locale,
    providers: input.providers,
  });
  const fromSelection = input.notice.fromSelection;
  return {
    id: input.notice.id,
    variant: "warning",
    icon: <ArrowRightLeftIcon />,
    title: copy.title,
    description: copy.detail,
    ...(fromSelection
      ? {
          actions: (
            <Button
              size="xs"
              variant="secondary"
              onClick={() => input.onSwitchBack(fromSelection, input.notice)}
            >
              <RotateCcwIcon />
              <span>{copy.switchBackLabel}</span>
            </Button>
          ),
        }
      : {}),
    dismissLabel: copy.dismissLabel,
    onDismiss: () => input.onDismiss(input.notice.id),
  };
}

export function ModelFallbackBanner({
  runs,
  turnItems,
  messages,
  currentModelSelection,
  providers,
  onSwitchBack,
  onDismiss,
  detached = true,
  className,
}: ModelFallbackBannerProps) {
  const locale = useLocale();
  const [dismissedNoticeId, setDismissedNoticeId] = useState<string | null>(null);

  const notice = extractLatestModelFallbackNotice({
    runs,
    turnItems,
    messages,
    currentModelSelection,
  });

  if (!isModelFallbackBannerActive(notice, currentModelSelection, dismissedNoticeId)) {
    return null;
  }

  const copy = formatModelFallbackBannerCopy(notice, { locale, providers });
  const fromSelection = notice.fromSelection;

  const handleDismiss = () => {
    setDismissedNoticeId(notice.id);
    onDismiss?.(notice.id);
  };

  return (
    <ComposerBanner.Root
      variant="warning"
      detached={detached}
      className={className}
      data-model-fallback-banner=""
      data-from-model={notice.fromModel}
      data-to-model={notice.toModel}
    >
      <ComposerBanner.Row layout="wrap-actions">
        <ComposerBanner.Icon>
          <ArrowRightLeftIcon />
        </ComposerBanner.Icon>
        <ComposerBanner.Content className="min-w-0 flex-wrap">
          <span className="font-medium text-foreground">{copy.title}</span>
          <ComposerBanner.Separator />
          <span className="truncate text-muted-foreground">{copy.detail}</span>
        </ComposerBanner.Content>
        <ComposerBanner.Actions>
          {fromSelection ? (
            <Button
              size="xs"
              variant="secondary"
              data-model-fallback-switch-back=""
              onClick={() => onSwitchBack(fromSelection, notice)}
            >
              <RotateCcwIcon />
              <span>{copy.switchBackLabel}</span>
            </Button>
          ) : null}
          <ComposerBanner.Dismiss aria-label={copy.dismissLabel} onClick={handleDismiss} />
        </ComposerBanner.Actions>
      </ComposerBanner.Row>
    </ComposerBanner.Root>
  );
}
