import type { AssistantPreset } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { msg, useGT } from "gt-react-native";
import { Pressable, StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { ProviderIcon } from "../../components/ProviderIcon";
import { AppText as Text } from "../../components/ui/AppText";
import { GlimmerPixelFox, type GlimmerFoxPose } from "../../components/ui/GlimmerPixelFox";
import { AssistantAvatarSvg } from "../../custom/AssistantHubPanel";
import { m } from "../../i18n/messages";
import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import type { MobileThemeAppearance } from "../../lib/mobileTheme";
import { DrawerMenuButton } from "../layout/workspace/WorkspaceDrawerContext";
import { useOptionalAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

export function formatCompactModelShortName(
  displayName: string,
  slug?: string | null | undefined,
): string {
  const raw = `${slug ?? ""} ${displayName}`.toLowerCase();
  // oxlint-disable-next-line t3code/no-untranslated-copy -- model name stays English
  if (raw.includes("opus")) return "Opus";
  // oxlint-disable-next-line t3code/no-untranslated-copy -- model name stays English
  if (raw.includes("sonnet")) return "Sonnet";
  // oxlint-disable-next-line t3code/no-untranslated-copy -- model name stays English
  if (raw.includes("haiku")) return "Haiku";
  // oxlint-disable-next-line t3code/no-untranslated-copy -- model name stays English
  if (raw.includes("neon")) return "Neon";
  // oxlint-disable-next-line t3code/no-untranslated-copy -- model name stays English
  if (raw.includes("carbon")) return "Carbon";
  // oxlint-disable-next-line t3code/no-untranslated-copy -- model name stays English
  if (raw.includes("astra")) return "Astra";
  // oxlint-disable-next-line t3code/no-untranslated-copy -- model name stays English
  if (raw.includes("sol")) return "Sol";
  const gptMatch =
    displayName.match(/gpt[-\s]?\d+(?:\.\d+)?/i) ?? slug?.match(/gpt[-\s]?\d+(?:\.\d+)?/i);
  if (gptMatch) return gptMatch[0].toUpperCase().replace(/\s+/g, "-");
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
  if (lower.includes("extra") || lower === "xhigh" || trimmed.includes("极高")) {
    return zh ? "极高" : "XHigh";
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

/**
 * Floating 44px thread header matching 手机-01 / 手机-02 / 手机-03:
 * [Drawer] [Fox + Title / Host · Status] [Agent Icon + Model·Effort] [New Thread]
 */
export function ThreadFloatingHeader(props: ThreadFloatingHeaderProps) {
  const gt = useGT();
  const tokens = getGlimmerDepthTokens(props.appearance);
  const appearancePrefs = useOptionalAppearancePreferences();
  const showFox = appearancePrefs?.statusFoxEnabled !== false;

  return (
    <View
      testID="thread-floating-header"
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
      }}
    >
      <DrawerMenuButton />

      <Pressable
        testID="thread-header-title-pill"
        accessibilityRole="button"
        accessibilityLabel={`${props.title}，${props.subtitle}`}
        onPress={
          props.onPressTitle
            ? () => {
                void Haptics.selectionAsync().catch(() => undefined);
                props.onPressTitle?.();
              }
            : undefined
        }
        style={({ pressed }) => ({
          flex: 1,
          minWidth: 0,
          minHeight: 44,
          paddingVertical: 4,
          borderRadius: 9999,
          backgroundColor: tokens.pillBg,
          borderWidth: StyleSheet.hairlineWidth > 0 ? 1 : 1,
          borderColor: tokens.line,
          paddingLeft: 8,
          paddingRight: 10,
          flexDirection: "row",
          alignItems: "center",
          gap: 7,
          opacity: pressed && props.onPressTitle ? 0.8 : 1,
          ...tokens.cardShadow,
        })}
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
        <View style={{ flex: 1, minWidth: 0, justifyContent: "center" }}>
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={1.3}
            style={{
              fontSize: 14,
              fontWeight: "600",
              lineHeight: 17,
              color: tokens.t1,
            }}
          >
            {props.title}
          </Text>
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={1.25}
            style={{
              fontSize: 11.5,
              lineHeight: 14,
              color: tokens.t3,
              marginTop: 1,
            }}
          >
            {props.subtitle}
          </Text>
        </View>
        {props.showTitleChevron ? (
          <Svg width={12} height={12} viewBox="0 0 12 12" fill="none">
            <Path
              d="M3 4.5 6 7.5l3-3"
              stroke={tokens.t3}
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Svg>
        ) : null}
      </Pressable>

      <Pressable
        testID="thread-header-model-pill"
        accessibilityRole="button"
        accessibilityLabel={gt("Switch model: {model}", { model: props.modelShortLabel })}
        disabled={!props.canOperateThread}
        onPress={() => {
          void Haptics.selectionAsync().catch(() => undefined);
          props.onPressModel();
        }}
        style={({ pressed }) => ({
          minHeight: 44,
          paddingVertical: 4,
          borderRadius: 9999,
          backgroundColor: tokens.pillBg,
          borderWidth: StyleSheet.hairlineWidth > 0 ? 1 : 1,
          borderColor: tokens.line,
          paddingHorizontal: 10,
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
          opacity: !props.canOperateThread ? 0.55 : pressed ? 0.78 : 1,
          ...tokens.cardShadow,
        })}
      >
        <ProviderIcon provider={props.providerDriver} iconUrl={props.providerIconUrl} size={15} />
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={1.25}
          style={{
            fontSize: 13,
            fontWeight: "500",
            color: tokens.t1,
            maxWidth: 86,
          }}
        >
          {props.modelShortLabel}
          {props.effortShortLabel ? (
            <Text style={{ fontWeight: "400", color: tokens.t2 }}>
              {`·${props.effortShortLabel}`}
            </Text>
          ) : null}
        </Text>
        <Svg width={11} height={11} viewBox="0 0 12 12" fill="none">
          <Path
            d="M3 4.5 6 7.5l3-3"
            stroke={tokens.t3}
            strokeWidth={1.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      </Pressable>

      <Pressable
        testID="thread-header-new-btn"
        accessibilityRole="button"
        accessibilityLabel={gt("New thread")}
        onPress={() => {
          void Haptics.selectionAsync().catch(() => undefined);
          props.onPressNewThread();
        }}
        style={({ pressed }) => ({
          width: 44,
          height: 44,
          borderRadius: 9999,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: tokens.pillBg,
          borderWidth: StyleSheet.hairlineWidth > 0 ? 1 : 1,
          borderColor: tokens.line,
          opacity: pressed ? 0.78 : 1,
          ...tokens.cardShadow,
        })}
      >
        <Svg width={18} height={18} viewBox="0 0 20 20" fill="none">
          <Path
            d="M11 3.5H5.5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V9"
            stroke={tokens.t1}
            strokeWidth={1.55}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M15.4 2.8a1.6 1.6 0 0 1 2.2 2.2L10.3 12.3 7.5 13l.7-2.8 7.2-7.4Z"
            stroke={tokens.t1}
            strokeWidth={1.55}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      </Pressable>
    </View>
  );
}
