import { normalizeModelDisplayName } from "../lib/modelOptions";
import { m, type MessageResolver } from "../i18n/messages";
import { msg, useMessages } from "gt-react-native";
import type { ModelSelection, ProviderInstanceId, RunId, ServerProvider } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { SymbolView } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { extractLatestCodexQuotaSwitchNotice } from "./codexQuotaPool";
import type { MobileThemeAppearance } from "../lib/mobileTheme";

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

const CAPACITY_MODEL_SWITCH_RE =
  /^.+?\s*当前满载或限流，已从\s+([^\s，。]+)\s+自动切换到\s+([^\s，。]+)[。.]?$/;
const CROSS_PROVIDER_MODEL_SWITCH_RE =
  /^已从\s+.+?[（(]([^()（）]+)[）)]\s*自动切换到\s+.+?[（(]([^()（）]+)[）)][。.]?$/;
const SIMPLE_MODEL_SWITCH_RE = /^已从\s+([^\s，。]+)\s+自动切换到\s+([^\s，。]+)[。.]?$/;
const CAPACITY_HINT_RE = /满载|限流|capacity|overloaded|rate[\s_-]*limit|429|cooldown/i;
const QUOTA_HINT_RE = /额度|quota|usage[\s_-]*limit/i;
const MODEL_SLUG_LIKE_RE = /^[a-z0-9][a-z0-9._:/-]*$/i;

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
    if (fromModel === toModel && rootRun.providerInstanceId === latestRun.providerInstanceId) {
      return null;
    }
    let rawMessage: string | undefined;
    if (turnItems) {
      for (const item of turnItems) {
        if (item.type === "system_notice" && String(item.runId ?? "") === String(latestRun.id)) {
          rawMessage = item.message;
          break;
        }
      }
    }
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

export function resolveMobileModelDisplayName(
  slug: string,
  providers?: ReadonlyArray<ServerProvider>,
  preferredInstanceId?: ProviderInstanceId | null,
): string {
  if (!providers || providers.length === 0) return slug;
  if (preferredInstanceId) {
    for (const provider of providers) {
      if (provider.instanceId !== preferredInstanceId) continue;
      for (const model of provider.models) {
        if (model.slug === slug && model.name.trim().length > 0) {
          return normalizeModelDisplayName(model.name.trim());
        }
      }
    }
  }
  for (const provider of providers) {
    for (const model of provider.models) {
      if (model.slug === slug && model.name.trim().length > 0) {
        return normalizeModelDisplayName(model.name.trim());
      }
    }
  }
  return slug;
}

export function formatMobileModelFallbackCopy(
  notice: ModelFallbackNotice,
  providers?: ReadonlyArray<ServerProvider>,
  resolve: MessageResolver = m,
): {
  readonly title: string;
  readonly detail: string | null;
  readonly switchBackLabel: string;
  readonly dismissLabel: string;
} {
  const from = resolveMobileModelDisplayName(notice.fromModel, providers, notice.fromInstanceId);
  const to = resolveMobileModelDisplayName(notice.toModel, providers, notice.toInstanceId);
  const sameModel = notice.fromModel === notice.toModel || from === to;
  const detail =
    notice.reason === "model_capacity"
      ? resolve(msg("The previous model is busy."))
      : notice.reason === "usage_limit"
        ? resolve(msg("The previous account is out of usage."))
        : null;
  return {
    title: sameModel
      ? resolve(msg("Continuing with another account"))
      : resolve(msg("Switched from {from} to {to}", { from, to })),
    detail,
    switchBackLabel: sameModel
      ? resolve(msg("Switch back to the previous account"))
      : resolve(msg("Switch back to the previous model")),
    dismissLabel: resolve(msg("Dismiss model switch notice")),
  };
}

export interface ModelFallbackBannerProps extends ExtractLatestModelFallbackInput {
  readonly providers?: ReadonlyArray<ServerProvider> | undefined;
  readonly appearance?: MobileThemeAppearance | undefined;
  readonly onSwitchBack: (fromSelection: ModelSelection, notice: ModelFallbackNotice) => void;
  readonly onDismiss?: ((noticeId: string) => void) | undefined;
}

export function ModelFallbackBanner(props: ModelFallbackBannerProps) {
  const resolve = useMessages();
  const [dismissedNoticeId, setDismissedNoticeId] = useState<string | null>(null);

  const notice = extractLatestModelFallbackNotice({
    runs: props.runs,
    turnItems: props.turnItems,
    messages: props.messages,
    currentModelSelection: props.currentModelSelection,
  });

  if (!isModelFallbackBannerActive(notice, props.currentModelSelection, dismissedNoticeId)) {
    return null;
  }

  if (notice.fromModel === notice.toModel && extractLatestCodexQuotaSwitchNotice(props))
    return null;

  const copy = formatMobileModelFallbackCopy(notice, props.providers, resolve);
  const fromSelection = notice.fromSelection;

  const handleSwitchBack = () => {
    if (!fromSelection) return;
    void Haptics.selectionAsync();
    props.onSwitchBack(fromSelection, notice);
  };

  const handleDismiss = () => {
    void Haptics.selectionAsync();
    setDismissedNoticeId(notice.id);
    props.onDismiss?.(notice.id);
  };

  return (
    <View
      testID="model-fallback-banner"
      className="mx-3 mb-2 flex-row items-center gap-2 rounded-2xl border border-warning-border bg-warning px-3 py-2"
      style={{ borderWidth: StyleSheet.hairlineWidth }}
    >
      <SymbolView
        name="arrow.left.arrow.right"
        size={13}
        tintColorClassName="accent-warning-foreground"
      />
      <View className="min-w-0 flex-1 gap-0.5">
        <AppText
          textRole="caption"
          numberOfLines={2}
          className="font-t3-medium text-warning-foreground"
        >
          {copy.title}
        </AppText>
        {copy.detail ? (
          <AppText textRole="micro" className="text-foreground-muted">
            {copy.detail}
          </AppText>
        ) : null}
      </View>

      {fromSelection ? (
        <Pressable
          testID="model-fallback-switch-back"
          accessibilityRole="button"
          accessibilityLabel={copy.switchBackLabel}
          onPress={handleSwitchBack}
          hitSlop={6}
          className="shrink-0 flex-row items-center gap-1 rounded-full border border-border-subtle bg-card px-2.5 py-1 active:opacity-75"
          style={{ borderWidth: StyleSheet.hairlineWidth }}
        >
          <SymbolView name="arrow.uturn.backward" size={11} tintColorClassName="accent-primary" />
          <AppText textRole="micro" className="font-t3-semibold text-primary-text">
            {copy.switchBackLabel}
          </AppText>
        </Pressable>
      ) : null}

      <Pressable
        testID="model-fallback-dismiss"
        accessibilityRole="button"
        accessibilityLabel={copy.dismissLabel}
        onPress={handleDismiss}
        hitSlop={8}
        className="shrink-0 rounded-full p-1 active:opacity-65"
      >
        <SymbolView name="xmark" size={12} tintColorClassName="accent-icon-muted" />
      </Pressable>
    </View>
  );
}
