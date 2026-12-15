import type { AssistantPreset } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { msg, useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { ProviderIcon } from "../../components/ProviderIcon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlimmerPixelFox, type GlimmerFoxPose } from "../../components/ui/GlimmerPixelFox";
import { AssistantAvatarSvg } from "../../custom/AssistantHubPanel";
import { m } from "../../i18n/messages";
import { useGlimmerDepthTokens } from "../../lib/useGlimmerDepthTokens";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { DrawerMenuButton } from "../layout/workspace/WorkspaceDrawerContext";
import { useOptionalAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

export function formatCompactModelShortName(
  displayName: string,
  slug?: string | null | undefined,
): string {
  const raw = `${slug ?? ""} ${displayName}`.toLowerCase();
  for (const family of ["opus", "sonnet", "haiku", "neon", "carbon", "astra", "sol"]) {
    if (raw.includes(family)) return `${family.slice(0, 1).toUpperCase()}${family.slice(1)}`;
  }
  const gptMatch =
    displayName.match(/gpt[-\s]?\d+(?:\.\d+)?/i) ?? slug?.match(/gpt[-\s]?\d+(?:\.\d+)?/i);
  if (gptMatch) return gptMatch[0].replace(/^gpt[-\s]?/i, "");
  if (raw.includes("codex")) return "Codex";
  const stripped = displayName
    .replace(/^(claude|openai|google|anthropic)\s+/i, "")
    .replace(/\s+\d+(?:\.\d+)*$/i, "")
    .trim();
  return stripped || displayName;
}

export function formatCompactEffortLabel(
  effortLabel: string | null | undefined,
  zh: boolean,
): string | null {
  const trimmed = effortLabel?.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower === "persistent") return zh ? "持续" : trimmed;
  if (lower === "ultra" || trimmed === "极高") return zh ? "极高" : trimmed;
  if (lower.includes("extra") || lower === "xhigh" || trimmed === "超高") {
    return zh ? "超高" : "XHigh";
  }
  if (lower.includes("max") || trimmed.includes("最大")) {
    return zh ? "最大" : m(msg("Max", { $context: "compact reasoning effort" }));
  }
  if (lower.includes("high") || trimmed.includes("高")) {
    return zh ? "高" : m(msg("High", { $context: "compact reasoning effort" }));
  }
  if (lower.includes("med") || trimmed.includes("中")) {
    return zh ? "中" : m(msg("Med", { $context: "compact reasoning effort" }));
  }
  if (lower.includes("low") || trimmed.includes("低")) {
    return zh ? "低" : m(msg("Low", { $context: "compact reasoning effort" }));
  }
  return trimmed.length <= 4 ? trimmed : trimmed.slice(0, 4);
}

export interface ThreadFloatingHeaderProps {
  readonly appearance: MobileThemeAppearance;
  readonly title: string;
  readonly subtitle: string;
  readonly foxPose: GlimmerFoxPose;
  readonly assistantAvatar?:
    | { readonly preset?: AssistantPreset | undefined; readonly seed?: string | undefined }
    | null
    | undefined;
  readonly showTitleChevron?: boolean | undefined;
  readonly providerDriver: string | null | undefined;
  readonly providerIconUrl?: string | null | undefined;
  readonly modelShortLabel: string;
  readonly effortShortLabel?: string | null | undefined;
  readonly canOperateThread: boolean;
  readonly onPressTitle?: () => void;
  readonly onPressModel: () => void;
  readonly onPressNewThread: () => void;
}

export function ThreadFloatingHeader(props: ThreadFloatingHeaderProps) {
  const gt = useGT();
  const tokens = useGlimmerDepthTokens(props.appearance);
  const appearancePrefs = useOptionalAppearancePreferences();
  const showFox = appearancePrefs?.statusFoxEnabled !== false;

  return (
    <View testID="thread-floating-header" className="flex-row items-center gap-1">
      <DrawerMenuButton />
      <Pressable
        testID="thread-header-title-pill"
        accessibilityRole={props.onPressTitle ? "button" : "header"}
        accessibilityLabel={[props.title, props.subtitle].filter(Boolean).join(", ")}
        disabled={!props.onPressTitle}
        onPress={() => {
          void Haptics.selectionAsync().catch(() => undefined);
          props.onPressTitle?.();
        }}
        className="min-h-[44px] min-w-0 flex-1 flex-row items-center gap-1.5 active:opacity-60"
      >
        {props.assistantAvatar ? (
          <AssistantAvatarSvg
            preset={props.assistantAvatar.preset}
            seed={props.assistantAvatar.seed}
            appearance={props.appearance}
            eyeColor={tokens.avatarEye}
            size={26}
            hideStatusDot
          />
        ) : showFox ? (
          <GlimmerPixelFox pose={props.foxPose} scale={2} />
        ) : null}
        <View className="min-w-0 flex-1 justify-center gap-0.5">
          <View className="min-w-0 flex-row items-center gap-1">
            <Text numberOfLines={1} className="shrink font-t3-semibold text-base">
              {props.title}
            </Text>
            {props.showTitleChevron ? (
              <SymbolView name="chevron.down" size={10} tintColor={tokens.t3} />
            ) : null}
          </View>
          {props.subtitle ? (
            <Text numberOfLines={1} ellipsizeMode="head" className="text-2xs text-foreground-muted">
              {props.subtitle}
            </Text>
          ) : null}
        </View>
      </Pressable>

      <Pressable
        testID="thread-header-model-pill"
        accessibilityRole="button"
        accessibilityLabel={gt("Switch model: {model}", {
          model: [props.modelShortLabel, props.effortShortLabel].filter(Boolean).join(", "),
        })}
        accessibilityState={{ disabled: !props.canOperateThread }}
        disabled={!props.canOperateThread}
        onPress={() => {
          void Haptics.selectionAsync().catch(() => undefined);
          props.onPressModel();
        }}
        className="min-h-[44px] min-w-[44px] max-w-[28%] flex-row items-center justify-center gap-1.5 rounded-xl px-1 active:bg-subtle disabled:opacity-50"
      >
        <ProviderIcon provider={props.providerDriver} iconUrl={props.providerIconUrl} size={16} />
        <View className="min-w-0 shrink">
          <Text numberOfLines={1} className="font-t3-medium text-xs">
            {props.modelShortLabel}
          </Text>
          {props.effortShortLabel ? (
            <Text numberOfLines={1} className="text-2xs text-foreground-muted">
              {props.effortShortLabel}
            </Text>
          ) : null}
        </View>
      </Pressable>

      <Pressable
        testID="thread-header-new-btn"
        accessibilityRole="button"
        accessibilityLabel={gt("New thread")}
        onPress={() => {
          void Haptics.selectionAsync().catch(() => undefined);
          props.onPressNewThread();
        }}
        className="size-[44px] items-center justify-center rounded-full active:bg-subtle"
      >
        <SymbolView name="square.and.pencil" size={20} tintColor={tokens.t1} />
      </Pressable>
    </View>
  );
}
