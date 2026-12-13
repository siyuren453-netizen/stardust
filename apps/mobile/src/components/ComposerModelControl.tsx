import type {
  ModelSelection,
  ProviderDriverKind,
  ProviderOptionSelection,
} from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { useCodexQuotaPoolText } from "../custom/codexQuotaPool";
import {
  compactModelLabel,
  formatMobileModelDisplayName,
  type ModelOption,
} from "../lib/modelOptions";
import { modelEffortMenu, resolveProviderOptionDescriptors } from "../lib/providerOptions";

import { ComposerInlineControl } from "./ComposerToolbar";
import { ModelEffortMenu } from "./ModelEffortMenu";
import { ProviderIcon } from "./ProviderIcon";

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
  readonly onPromptChange: (prompt: string) => void;
  readonly onUpdateOptionSelections: (options: ReadonlyArray<ProviderOptionSelection>) => void;
}) {
  const gt = useGT();

  const tPool = useCodexQuotaPoolText();
  const descriptors = resolveProviderOptionDescriptors({
    capabilities: props.modelOption?.capabilities,
    selections: props.selection?.options,
  });
  const effort =
    props.selection && !props.modelOption?.isUnavailable
      ? modelEffortMenu({
          descriptors,
          selection: props.selection,
          reportedSelection: props.reportedSelection,
          prompt: props.prompt,
        })
      : null;
  const isPooledCodex =
    props.codexQuotaPool != null &&
    props.codexQuotaPool.accountCount >= 2 &&
    (props.provider === "codex" || props.modelOption?.providerDriver === "codex");
  const badge = isPooledCodex ? undefined : props.modelOption?.providerBadge;
  const fullLabel =
    formatMobileModelDisplayName(props.selection?.model, props.modelOption) ?? gt("Choose model");
  const modelLabel = compactModelLabel(
    fullLabel,
    props.provider ?? props.modelOption?.providerDriver,
  );
  const model = (
    <ComposerInlineControl
      accessibilityLabel={[
        effort ? gt("Switch model") : gt("Model and reasoning settings"),
        modelLabel,
        isPooledCodex
          ? tPool("Codex Smart Quota Pool")
          : badge?.showBadge
            ? badge.displayName
            : null,
      ]
        .filter(Boolean)
        .join(", ")}
      size={props.size}
      compact={props.compact}
      disabled={props.disabled}
      emphasized
      renderIcon={(size) => (
        <ProviderIcon
          provider={props.modelOption?.providerDriver ?? props.provider}
          iconUrl={props.modelOption?.providerIconUrl}
          size={size}
        />
      )}
      label={modelLabel}
      showChevron={false}
      maxWidth="100%"
      onPress={props.onPress}
    />
  );
  if (!effort) return model;
  return (
    <View
      className="min-w-0 flex-1 flex-row items-center justify-between"
      style={{ maxWidth: "100%" }}
    >
      <View className="min-w-0 shrink">{model}</View>
      <ModelEffortMenu
        key={props.modelOption?.key}
        menu={effort}
        disabled={props.disabled}
        compact={props.compact}
        modelLabel={modelLabel}
        onChange={(change) => {
          if (props.disabled) return;
          void Haptics.selectionAsync();
          if (change.prompt !== props.prompt) props.onPromptChange(change.prompt);
          props.onUpdateOptionSelections(change.modelOptions ?? []);
        }}
      />
    </View>
  );
}
