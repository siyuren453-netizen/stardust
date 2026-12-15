import {
  localizeReasoningDescriptorLabel,
  localizeReasoningEffortLabel,
} from "@t3tools/client-runtime/state/thread-execution";
import type { EnvironmentId, ProviderInstanceId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, View, useWindowDimensions, type ViewInstance } from "react-native";

import { providerCatalogRefreshError } from "../features/threads/provider-catalog-refresh";
import type { modelEffortMenu } from "../lib/providerOptions";
import { useGlimmerDepthTokens } from "../lib/useGlimmerDepthTokens";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";
import { SymbolView } from "./ui/AppSymbol";
import { AppText } from "./ui/AppText";
import { ComposerChoicePanel } from "./ui/ComposerChoicePanel";
import * as Dialog from "./ui/Dialog";

type EffortMenu = NonNullable<ReturnType<typeof modelEffortMenu>>;
export type ModelEffortChange = NonNullable<ReturnType<EffortMenu["change"]>>;
type RefreshTarget = {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
};

function RefreshChoices(props: RefreshTarget) {
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const refresh = useAtomCommand(serverEnvironment.refreshProviders, { reportFailure: false });
  const reload = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await refresh({
        environmentId: props.environmentId,
        input: { instanceId: props.instanceId, refreshModels: true },
      });
      const error = providerCatalogRefreshError(result);
      if (error) Dialog.alert(gt("Provider discovery failed."), error);
    } catch {
      Dialog.alert(gt("Provider discovery failed."));
    }
    setBusy(false);
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ busy }}
      disabled={busy}
      onPress={() => void reload()}
      className="min-h-11 items-center justify-center rounded-2xl bg-subtle active:opacity-60"
    >
      <AppText className="font-t3-medium text-primary">
        {busy ? gt("Refreshing…") : gt("Refresh")}
      </AppText>
    </Pressable>
  );
}

export function ModelEffortMenu(props: {
  readonly menu: EffortMenu;
  readonly modelLabel: string;
  readonly compact?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly refreshTarget?: RefreshTarget | undefined;
  readonly onChange: (change: ModelEffortChange) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const tokens = useGlimmerDepthTokens();
  const anchor = useRef<ViewInstance>(null);
  const [open, setOpen] = useState(false);
  const { menu } = props;
  const { fontScale, width } = useWindowDimensions();
  const columns = Math.min(menu.choices.length, fontScale > 1.25 || width < 340 ? 2 : 4);
  const title = localizeReasoningDescriptorLabel(
    menu.descriptor?.label ?? "Reasoning effort",
    messages,
  );
  const current = menu.currentLabel ?? gt("Default");
  const label = localizeReasoningEffortLabel(current, messages) ?? current;
  const accessibilityLabel = [props.modelLabel, title, label].join(", ");
  const adjustable = menu.choices.length > 0 && !menu.locked;
  const close = () => setOpen(false);
  return (
    <View
      ref={anchor}
      collapsable={false}
      style={{ flexShrink: 0, maxWidth: props.compact ? 92 : 112 }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ disabled: Boolean(props.disabled), expanded: open }}
        disabled={props.disabled}
        className="min-h-11 min-w-11 items-center justify-center active:opacity-60"
        onPress={() => setOpen(true)}
      >
        <View
          className="flex-row items-center gap-1 rounded-full px-2.5 py-1.5"
          style={{ backgroundColor: props.disabled ? tokens.surfaceSubtle : tokens.accentSoft }}
        >
          <AppText
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
            className="shrink font-t3-semibold text-xs"
            style={{ color: props.disabled ? tokens.t3 : tokens.accentText }}
          >
            {label}
          </AppText>
          {!props.disabled ? (
            <SymbolView
              name={adjustable ? "chevron.down" : "info.circle"}
              size={adjustable ? 10 : 12}
              tintColor={tokens.accentText}
              type="monochrome"
            />
          ) : null}
        </View>
      </Pressable>
      {open && !props.disabled ? (
        <ComposerChoicePanel anchor={anchor} title={title} onClose={close}>
          {adjustable ? (
            <View className="flex-row flex-wrap px-1 pb-1">
              {menu.choices.map((choice) => {
                const selected = choice.id === menu.currentValue;
                const name = localizeReasoningEffortLabel(choice.label, messages) ?? choice.label;
                return (
                  <View key={choice.id} style={{ width: `${100 / columns}%` }} className="p-1">
                    <Pressable
                      accessibilityRole="radio"
                      accessibilityLabel={name}
                      accessibilityState={{ selected, checked: selected }}
                      className="min-h-11 items-center justify-center rounded-2xl px-1 py-2 active:opacity-65"
                      style={{ backgroundColor: selected ? tokens.accent : tokens.surfaceSubtle }}
                      onPress={() => {
                        const change = menu.change(choice.id);
                        if (!change) return;
                        close();
                        props.onChange(change);
                      }}
                    >
                      <AppText
                        numberOfLines={2}
                        adjustsFontSizeToFit
                        minimumFontScale={0.78}
                        className="text-center font-t3-semibold text-sm"
                        style={{ color: selected ? tokens.accentFg : tokens.t1 }}
                      >
                        {name}
                      </AppText>
                    </Pressable>
                  </View>
                );
              })}
            </View>
          ) : (
            <View className="gap-3 px-2 pb-2">
              <AppText className="text-sm text-foreground-muted">
                {menu.locked
                  ? gt(
                      'Your prompt contains "ultrathink" in the text. Remove it to change this option.',
                    )
                  : menu.descriptor
                    ? gt("{model} only supports {level}.", {
                        model: props.modelLabel,
                        level: label,
                      })
                    : gt("Reasoning levels are unavailable for {model}.", {
                        model: props.modelLabel,
                      })}
              </AppText>
              {!menu.descriptor && props.refreshTarget ? (
                <RefreshChoices {...props.refreshTarget} />
              ) : null}
            </View>
          )}
        </ComposerChoicePanel>
      ) : null}
    </View>
  );
}
