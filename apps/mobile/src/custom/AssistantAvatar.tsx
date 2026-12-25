import { useAtomValue } from "@effect/atom-react";
import type { AssistantPreset } from "@t3tools/contracts";
import { parseBotMascot } from "@t3tools/shared/custom/orca-bot-mascots";
import type { BotHomeSummary } from "@t3tools/shared/custom/orca-bot-types";
import { Image } from "expo-image";
import { memo, useMemo, useState } from "react";
import { StyleSheet, useColorScheme, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../components/ui/AppSymbol";
import { AppText } from "../components/ui/AppText";
import { getGlimmerDepthTokens, type GlimmerDepthTokens } from "../lib/glimmerDepthSurface";
import { useGlimmerDepthTokens } from "../lib/useGlimmerDepthTokens";
import type { MobileThemeAppearance } from "../lib/mobileTheme";
import {
  ASSISTANT_BOT_SHAPES,
  resolveAssistantVisual,
  type AssistantMood,
  type AssistantPaletteId,
  type AssistantShapeId,
  type AssistantShapeSpec,
} from "./assistantProfiles";
import type { BotHomeClient } from "./botHomeClient";
import { emptyBotQuery, makeMobileBotQuery } from "./mobile-bot-query";
import { MOBILE_BOT_MASCOTS } from "./mobileBotMascots";

export type GlimmerAvatarColorKey = keyof GlimmerDepthTokens["avatarPalette"];

export interface GlimmerAvatarVisual {
  readonly shape: AssistantShapeSpec;
  readonly fillColor: string;
  readonly eyeColor: string;
  readonly colorKey: GlimmerAvatarColorKey;
}

export const SPECIALIST_AVATAR_SLOTS: readonly {
  readonly shape: AssistantShapeId;
  readonly colorKey: Exclude<GlimmerAvatarColorKey, "violet">;
}[] = [
  { shape: "hex", colorKey: "green" },
  { shape: "capsule", colorKey: "coral" },
  { shape: "teardrop", colorKey: "rose" },
  { shape: "star", colorKey: "olive" },
  { shape: "cloud", colorKey: "teal" },
  { shape: "clover", colorKey: "sky" },
];

function mapPaletteIdToGlimmerKey(paletteId: AssistantPaletteId): GlimmerAvatarColorKey {
  switch (paletteId) {
    case "violet":
    case "indigo":
      return "violet";
    case "emerald":
      return "green";
    case "coral":
      return "coral";
    case "rose":
      return "rose";
    case "amber":
      return "olive";
    case "teal":
      return "teal";
    case "sky":
    default:
      return "sky";
  }
}

function hashSeed(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function resolveGlimmerAvatarVisual(input: {
  readonly preset?: AssistantPreset | undefined;
  readonly seed?: string | undefined;
  readonly slotIndex?: number | undefined;
  readonly appearance: MobileThemeAppearance;
  readonly eyeColor?: string | undefined;
  readonly tokens?: GlimmerDepthTokens | undefined;
}): GlimmerAvatarVisual {
  const tokens = input.tokens ?? getGlimmerDepthTokens(input.appearance);
  const eyeColor = input.eyeColor ?? tokens.bg;

  if (input.preset !== undefined) {
    const visual = resolveAssistantVisual(input.preset, input.seed);
    const colorKey = mapPaletteIdToGlimmerKey(visual.palette.id);
    return {
      shape: visual.shape,
      fillColor: tokens.avatarPalette[colorKey],
      eyeColor,
      colorKey,
    };
  }

  const slotNumber =
    input.seed && input.seed.length > 0
      ? hashSeed(input.seed) % SPECIALIST_AVATAR_SLOTS.length
      : input.slotIndex !== undefined
        ? ((input.slotIndex % SPECIALIST_AVATAR_SLOTS.length) + SPECIALIST_AVATAR_SLOTS.length) %
          SPECIALIST_AVATAR_SLOTS.length
        : 0;
  const slot = SPECIALIST_AVATAR_SLOTS[slotNumber] ?? SPECIALIST_AVATAR_SLOTS[0]!;
  return {
    shape: ASSISTANT_BOT_SHAPES[slot.shape],
    fillColor: tokens.avatarPalette[slot.colorKey],
    eyeColor,
    colorKey: slot.colorKey,
  };
}

export interface AssistantAvatarSvgProps {
  readonly avatar?: string | undefined;
  readonly bot?: BotHomeSummary | undefined;
  readonly botClient?: BotHomeClient | null | undefined;
  readonly preset?: AssistantPreset | undefined;
  readonly seed?: string | undefined;
  readonly slotIndex?: number | undefined;
  readonly size?: number | undefined;
  readonly mood?: AssistantMood | undefined;
  readonly appearance?: MobileThemeAppearance | undefined;
  readonly eyeColor?: string | undefined;
  readonly customEmoji?: string | undefined;
  readonly hideStatusDot?: boolean | undefined;
}

export const AssistantAvatarSvg = memo(function AssistantAvatarSvg(props: AssistantAvatarSvgProps) {
  const mascot = parseBotMascot(props.avatar ?? props.bot?.avatar);
  const size = props.size ?? 40;
  if (mascot) {
    return (
      <Image
        source={MOBILE_BOT_MASCOTS[mascot]()}
        style={{ width: size, height: size, borderRadius: size / 2 }}
      />
    );
  }
  if (props.bot?.avatar === "custom" && props.botClient) {
    return <UploadedBotAvatar key={props.bot.id + props.bot.updatedAt} {...props} />;
  }
  return <AssistantAvatarFallback {...props} />;
});

export const MobileBotAvatar = AssistantAvatarSvg;

function UploadedBotAvatar(props: AssistantAvatarSvgProps) {
  const botId = props.bot?.id;
  const revision = props.bot?.updatedAt;
  const client = props.botClient;
  const sourceAtom = useMemo(
    () =>
      botId && revision && client
        ? makeMobileBotQuery(() => client.avatarSource(botId, revision))
        : emptyBotQuery,
    [botId, revision, client],
  );
  const result = useAtomValue(sourceAtom);
  const [failedSource, setFailedSource] = useState<typeof result | null>(null);
  const source = result._tag === "Success" && result !== failedSource ? result.value : null;

  const size = props.size ?? 40;
  return source ? (
    <Image
      source={source}
      cachePolicy="none"
      onError={() => setFailedSource(result)}
      style={{ width: size, height: size, borderRadius: size / 2 }}
    />
  ) : (
    <AssistantAvatarFallback {...props} />
  );
}

const ASSISTANT_PRESET_SYMBOLS: Record<AssistantPreset, AppSymbolName> = {
  butler: "sun.max",
  development: "terminal",
  slides: "chart.bar.xaxis",
  writing: "pencil",
  intelligence: "brain",
  research: "magnifyingglass",
  design: "paintbrush",
};

const AssistantAvatarFallback = memo(function AssistantAvatarFallback({
  preset,
  seed,
  slotIndex,
  size = 40,
  mood = "idle",
  appearance,
  eyeColor,
  customEmoji,
  hideStatusDot = true,
}: AssistantAvatarSvgProps) {
  const systemScheme = useColorScheme() === "dark" ? "dark" : "light";
  const resolvedAppearance = appearance ?? systemScheme;
  const tokens = useGlimmerDepthTokens(resolvedAppearance);
  const visual = resolveGlimmerAvatarVisual({
    preset,
    seed,
    slotIndex,
    appearance: resolvedAppearance,
    eyeColor: eyeColor ?? tokens.avatarEye,
    tokens,
  });

  const cleanedEmoji = customEmoji?.trim() ?? "";
  const isDark = resolvedAppearance === "dark";
  const cornerRadius = Math.max(6, Math.round(size * 0.28));
  const symbolName: AppSymbolName = preset ? ASSISTANT_PRESET_SYMBOLS[preset] : "bubble.left";
  const symbolSize = Math.max(12, Math.round(size * 0.48));
  const tileBg = hexToRgba(visual.fillColor, isDark ? 0.16 : 0.1);
  const tileBorder = hexToRgba(visual.fillColor, isDark ? 0.3 : 0.2);

  const dotColor = hideStatusDot
    ? null
    : mood === "working"
      ? tokens.lamp
      : mood === "waiting"
        ? tokens.statusWarnColor
        : mood === "error"
          ? tokens.bad
          : null;

  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: cornerRadius,
        borderCurve: "continuous",
        backgroundColor: tileBg,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: tileBorder,
      }}
      className="relative items-center justify-center"
    >
      {cleanedEmoji.length > 0 ? (
        <AppText
          style={{
            fontSize: Math.round(size * 0.48),
            lineHeight: Math.round(size * 0.58),
            includeFontPadding: false,
          }}
        >
          {cleanedEmoji}
        </AppText>
      ) : (
        <SymbolView name={symbolName} size={symbolSize} tintColor={visual.fillColor} />
      )}

      {dotColor ? (
        <View
          style={{
            position: "absolute",
            right: -1,
            bottom: -1,
            width: 9,
            height: 9,
            borderRadius: 4.5,
            backgroundColor: dotColor,
            borderWidth: 1.5,
            borderColor: tokens.surfaceCard,
          }}
        />
      ) : null}
    </View>
  );
});

function hexToRgba(hex: string, alpha: number): string {
  const cleaned = hex.replace("#", "");
  if (cleaned.length !== 6) return hex;
  const r = Number.parseInt(cleaned.slice(0, 2), 16);
  const g = Number.parseInt(cleaned.slice(2, 4), 16);
  const b = Number.parseInt(cleaned.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function getAssistantAvatarTrayColor(
  preset: AssistantPreset | undefined,
  seed: string | undefined,
  appearance: MobileThemeAppearance,
): string {
  const visual = resolveGlimmerAvatarVisual({ preset, seed, appearance });
  return hexToRgba(visual.fillColor, appearance === "dark" ? 0.16 : 0.12);
}

export interface AssistantAvatarBadgeProps {
  readonly preset?: AssistantPreset | undefined;
  readonly seed?: string | undefined;
  readonly slotIndex?: number | undefined;
  readonly mood?: AssistantMood | undefined;
  readonly appearance?: MobileThemeAppearance | undefined;
  readonly boxSize?: number | undefined;
  readonly avatarSize?: number | undefined;
  readonly borderRadius?: number | undefined;
  readonly eyeColor?: string | undefined;
  readonly hideStatusDot?: boolean | undefined;
}

export const AssistantAvatarBadge = memo(function AssistantAvatarBadge({
  preset,
  seed,
  slotIndex,
  mood = "idle",
  appearance,
  boxSize = 40,
  avatarSize,
  eyeColor,
  hideStatusDot = true,
}: AssistantAvatarBadgeProps) {
  const systemScheme = useColorScheme() === "dark" ? "dark" : "light";
  const resolvedAppearance = appearance ?? systemScheme;

  return (
    <View
      style={{
        width: boxSize,
        height: boxSize,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <AssistantAvatarSvg
        preset={preset}
        seed={seed}
        slotIndex={slotIndex}
        mood={mood}
        appearance={resolvedAppearance}
        eyeColor={eyeColor}
        size={avatarSize ?? boxSize}
        hideStatusDot={hideStatusDot}
      />
    </View>
  );
});
