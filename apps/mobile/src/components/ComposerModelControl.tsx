import type {
  EnvironmentId,
  ModelSelection,
  ServerConfig,
  ProviderDriverKind,
  ProviderOptionSelection,
} from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { View, type ViewInstance } from "react-native";
import { ComposerModelChoices } from "./ComposerModelChoices";

import { useCodexQuotaPoolText } from "../custom/codexQuotaPool";
import {
  compactModelLabel,
  formatMobileModelDisplayName,
  type ModelOption,
} from "../lib/modelOptions";
import { modelEffortMenu, resolveProviderOptionDescriptors } from "../lib/providerOptions";

import { ComposerInlineControl } from "./ComposerToolbar";
import { ModelEffortMenu } from "./ModelEffortMenu";

export interface ComposerCodexQuotaPoolInfo {
  readonly accountCount: number;
  readonly remainingPercent?: number | null | undefined;
}

export function ComposerModelControl(props: {
  readonly environmentId: EnvironmentId;
  readonly serverConfig: ServerConfig | null;
  readonly modelOptions: ReadonlyArray<ModelOption>;
  readonly onSelectModel: (model: ModelOption) => void;
  readonly modelOption: ModelOption | null;
  readonly selection: ModelSelection | null;
  readonly provider: ProviderDriverKind | undefined;
  readonly reportedSelection?: ModelSelection | null | undefined;
  readonly prompt: string;
  readonly codexQuotaPool?: ComposerCodexQuotaPoolInfo | null | undefined;
  readonly disabled?: boolean;
  readonly size?: "regular" | "large";
  /** Shows a compact model and reasoning summary for the collapsed composer. */
  readonly compact?: boolean;
  readonly onPress: () => void;
  readonly onPromptChange: (prompt: string) => void;
  readonly onUpdateOptionSelections: (options: ReadonlyArray<ProviderOptionSelection>) => void;
}) {
  const gt = useGT();

  const tPool = useCodexQuotaPoolText();
  const anchor = useRef<ViewInstance>(null);
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const descriptors = resolveProviderOptionDescriptors({
    capabilities: props.modelOption?.isUnavailable ? null : props.modelOption?.capabilities,
    selections: props.selection?.options,
  });
  const effort = props.selection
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
  const shortName = compactModelLabel(
    fullLabel,
    props.provider ?? props.modelOption?.providerDriver,
  );
  const modelLabel = effort
    ? shortName.replace(/\s+(?:low|medium|high|xhigh|extra high|max|ultra)$/iu, "")
    : shortName;
  const model = (
    <ComposerInlineControl
      accessibilityLabel={[
        effort ? gt("Switch model") : gt("Model and reasoning settings"),
        fullLabel,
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
      expanded={open}
      emphasized
      label={modelLabel}
      maxWidth="100%"
      onPress={() => setOpen(true)}
    />
  );
  return (
    <View className="min-w-0 flex-1 flex-row items-center gap-1.5" style={{ maxWidth: "100%" }}>
      <View
        ref={anchor}
        collapsable={false}
        className="min-w-[44px] shrink justify-center android:min-w-[48px]"
      >
        <View className="overflow-hidden rounded-full border border-border-subtle bg-subtle">
          <View className="-my-1">{model}</View>
        </View>
      </View>
      {open && !props.disabled ? (
        <ComposerModelChoices
          anchor={anchor}
          config={props.serverConfig}
          models={props.modelOptions}
          selection={props.selection}
          reportedSelection={props.reportedSelection}
          prompt={props.prompt}
          onClose={close}
          onBrowse={() => {
            close();
            props.onPress();
          }}
          onSelect={(choice) => {
            close();
            void Haptics.selectionAsync();
            props.onSelectModel(choice);
          }}
        />
      ) : null}
      {effort && props.selection ? (
        <ModelEffortMenu
          key={props.selection.instanceId + ":" + props.selection.model}
          refreshTarget={{
            environmentId: props.environmentId,
            instanceId: props.selection.instanceId,
          }}
          menu={effort}
          disabled={props.disabled}
          compact={props.compact}
          modelLabel={fullLabel}
          onChange={(change) => {
            if (props.disabled) return;
            void Haptics.selectionAsync();
            if (change.prompt !== props.prompt) props.onPromptChange(change.prompt);
            props.onUpdateOptionSelections(change.modelOptions ?? []);
          }}
        />
      ) : null}
    </View>
  );
}
