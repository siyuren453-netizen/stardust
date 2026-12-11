import type { ModelSelection, ProviderDriverKind } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";
import {
  buildTraitsTriggerDisplay,
  getPromptControlledTraits,
  isReasoningControl,
} from "@t3tools/client-runtime/model-traits";
import { resolveModelShortName } from "@t3tools/client-runtime/provider-clients";
import { useCodexQuotaPoolText } from "../custom/codexQuotaPool";
import { formatMobileModelDisplayName, type ModelOption } from "../lib/modelOptions";
import { resolveProviderOptionDescriptors } from "../lib/providerOptions";
import { SymbolView } from "./ui/AppSymbol";
import { AppText as Text } from "./ui/AppText";
import { ComposerInlineControl } from "./ComposerToolbar";
import { ProviderIcon, ProviderInstanceIcon, providerInstanceNameLabel } from "./ProviderIcon";

export interface ComposerCodexQuotaPoolInfo {
  readonly accountCount: number;
  readonly remainingPercent?: number | null | undefined;
}

export function ComposerModelControl(props: {
  readonly modelOption: ModelOption | null;
  readonly selection: ModelSelection | null;
  readonly provider: ProviderDriverKind | undefined;
  readonly reportedSelection?: ModelSelection | null | undefined;
  readonly prompt: string;
  readonly surfaceColor: string;
  readonly codexQuotaPool?: ComposerCodexQuotaPoolInfo | null | undefined;
  readonly disabled?: boolean;
  readonly size?: "regular" | "large";
  readonly iconOnly?: boolean;
  /** Shows a compact model and reasoning summary for the collapsed composer. */
  readonly compact?: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const tPool = useCodexQuotaPoolText();
  const descriptors = resolveProviderOptionDescriptors({
    capabilities: props.modelOption?.capabilities,
    selections: props.selection?.options,
  });
  const promptTraits = getPromptControlledTraits(descriptors, props.prompt);
  const summary = props.provider
    ? buildTraitsTriggerDisplay(
        {
          descriptors: props.compact ? descriptors.filter(isReasoningControl) : descriptors,
          primarySelectDescriptorId: promptTraits.primarySelectDescriptor?.id ?? null,
          ultrathinkPromptControlled: promptTraits.ultrathinkPromptControlled,
          modelSelection: props.selection,
          reportedModelSelection: props.reportedSelection,
        },
        m,
      ).label
    : "";
  const isPooledCodex =
    props.codexQuotaPool != null &&
    props.codexQuotaPool.accountCount >= 2 &&
    (props.provider === "codex" || props.modelOption?.providerDriver === "codex");
  const badge = isPooledCodex ? undefined : props.modelOption?.providerBadge;
  const fullLabel =
    formatMobileModelDisplayName(props.selection?.model, props.modelOption) ?? gt("Choose model");
  const compactLabel = props.compact && resolveModelShortName({ name: fullLabel }, props.provider);
  const providerNameLabel = badge
    ? providerInstanceNameLabel({
        provider: props.modelOption?.providerDriver,
        iconUrl: props.modelOption?.providerIconUrl,
        displayName: badge.displayName,
        showBadge: badge.showBadge,
      })
    : null;
  const poolBadgeText = isPooledCodex ? tPool("Smart pool") : null;
  const textClassName =
    props.size === "large" ? "text-sm text-foreground-muted" : "text-xs text-foreground-muted";
  const summaryText = summary ? (
    <Text className={textClassName} numberOfLines={1}>
      {summary}
    </Text>
  ) : undefined;
  return (
    <ComposerInlineControl
      accessibilityLabel={[
        gt("Model and reasoning settings"),
        fullLabel,
        isPooledCodex
          ? tPool("Codex Smart Quota Pool")
          : badge?.showBadge
            ? badge.displayName
            : null,
        summary,
      ]
        .filter(Boolean)
        .join(", ")}
      size={props.size}
      disabled={props.disabled}
      emphasized
      renderIcon={(size) =>
        badge?.showBadge ? (
          <ProviderInstanceIcon
            iconUrl={props.modelOption?.providerIconUrl}
            provider={props.modelOption?.providerDriver}
            displayName={badge.displayName}
            accentColor={badge.accentColor}
            showBadge
            surfaceColor={props.surfaceColor}
            size={size}
          />
        ) : (
          <ProviderIcon
            iconUrl={props.modelOption?.providerIconUrl}
            provider={props.modelOption?.providerDriver}
            size={size}
          />
        )
      }
      label={props.compact ? compactLabel || fullLabel : (providerNameLabel ?? fullLabel)}
      labelEllipsizeMode={!props.compact && providerNameLabel ? "middle" : undefined}
      iconOnly={props.iconOnly}
      suffixWidth={!props.compact && providerNameLabel ? 96 : undefined}
      preserveSuffix={props.compact === true}
      showChevron={!props.compact}
      suffix={
        props.compact ? (
          summaryText
        ) : providerNameLabel ? (
          <Text className={textClassName} numberOfLines={1}>
            {fullLabel}
            {summary ? ` · ${summary}` : ""}
          </Text>
        ) : isPooledCodex ? (
          <View className="flex-row items-center gap-1">
            {summaryText}
            <View className="shrink-0 flex-row items-center gap-0.5 rounded-full bg-subtle px-1.5 py-0.5">
              <SymbolView
                name="arrow.left.arrow.right"
                size={9}
                tintColorClassName="accent-primary"
                type="monochrome"
              />
              <Text className="text-3xs font-t3-medium text-foreground-muted" numberOfLines={1}>
                {poolBadgeText}
              </Text>
            </View>
          </View>
        ) : (
          summaryText
        )
      }
      maxWidth={props.compact ? 152 : "100%"}
      onPress={props.onPress}
    />
  );
}
