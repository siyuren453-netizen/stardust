import {
  localizeReasoningDescriptorLabel,
  localizeReasoningEffortLabel,
} from "@t3tools/client-runtime/state/thread-execution";
import type { EnvironmentId, ProviderInstanceId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, View, type ViewInstance } from "react-native";

import { providerCatalogRefreshError } from "../features/threads/provider-catalog-refresh";
import type { modelEffortMenu } from "../lib/providerOptions";
import { useGlimmerDepthTokens } from "../lib/useGlimmerDepthTokens";
import { themeColorWithAlpha } from "../lib/mobileTheme";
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
      className="min-h-[44px] items-center justify-center rounded-full bg-subtle active:opacity-60"
    >
      <AppText className="font-t3-medium text-primary-text">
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
      className="min-w-[44px] max-w-[44%] shrink-0 android:min-w-[48px]"
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ disabled: Boolean(props.disabled), expanded: open }}
        disabled={props.disabled}
        className="min-h-[44px] min-w-[44px] items-center justify-center active:opacity-60 android:min-h-[48px] android:min-w-[48px]"
        onPress={() => setOpen(true)}
      >
        <View
          className="min-h-[34px] flex-row items-center justify-center gap-1 rounded-full border px-2.5"
          style={{
            backgroundColor: tokens.accentSoft,
            borderColor: themeColorWithAlpha(tokens.accentText, 0.22),
          }}
        >
          <AppText
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.86}
            className={
              props.compact ? "shrink font-t3-medium text-xs" : "shrink font-t3-medium text-sm"
            }
            style={{ color: props.disabled ? tokens.t3 : tokens.accentText }}
          >
            {label}
          </AppText>
          {!props.disabled ? (
            <SymbolView
              name="chevron.down"
              size={12}
              tintColor={props.disabled ? tokens.t3 : tokens.accentText}
              type="monochrome"
            />
          ) : null}
        </View>
      </Pressable>
      {open && !props.disabled ? (
        <ComposerChoicePanel anchor={anchor} title={title} onClose={close}>
          {adjustable ? (
            <View accessibilityRole="radiogroup">
              {menu.choices.map((choice) => {
                const selected = choice.id === menu.currentValue;
                const name = localizeReasoningEffortLabel(choice.label, messages) ?? choice.label;
                return (
                  <Pressable
                    key={choice.id}
                    accessibilityRole="radio"
                    accessibilityLabel={name}
                    accessibilityState={{ selected, checked: selected }}
                    className="min-h-[48px] flex-row items-center gap-3 rounded-xl px-3 py-2 active:bg-subtle"
                    onPress={() => {
                      const change = menu.change(choice.id);
                      if (!change) return;
                      close();
                      props.onChange(change);
                    }}
                  >
                    <AppText
                      className="min-w-0 flex-1 text-base"
                      style={{ color: selected ? tokens.accentText : tokens.t1 }}
                    >
                      {name}
                    </AppText>
                    {selected ? (
                      <SymbolView
                        name="checkmark"
                        size={17}
                        weight="semibold"
                        tintColor={tokens.accentText}
                      />
                    ) : null}
                  </Pressable>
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
