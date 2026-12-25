import { useGT } from "gt-react-native";
import { Platform, StyleSheet, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { GlimmerPressable } from "../../components/ui/GlimmerPressable";
import { getGlimmerDepthTokens } from "../../lib/glimmerDepthSurface";
import { useGlimmerDepthTokens } from "../../lib/useGlimmerDepthTokens";

export function HomeNewTaskBar(props: { readonly onStartNewTask: () => void }) {
  const gt = useGT();
  const tokens = useGlimmerDepthTokens();
  const fallback = getGlimmerDepthTokens(tokens.isDark ? "dark" : "light");
  const prompt = gt("What would you like Glimmer to do?");
  const topHighlight = tokens.composerTopHighlight ?? fallback.composerTopHighlight;
  const cardBg = tokens.silkCardBg ?? fallback.silkCardBg;
  const cardBorder = tokens.silkCardBorder ?? fallback.silkCardBorder;
  const inkBg = tokens.obsidianActionPrimaryBg ?? fallback.obsidianActionPrimaryBg;
  const inkFg = tokens.obsidianActionPrimaryFg ?? fallback.obsidianActionPrimaryFg;
  const mutedText = tokens.t2 ?? fallback.t2;

  const buttonBody = (
    <GlimmerPressable
      haptic="light"
      pressScale={0.98}
      accessibilityRole="button"
      accessibilityLabel={prompt}
      onPress={props.onStartNewTask}
      className="min-h-[52px] flex-row items-center gap-3 px-3.5 py-2.5"
    >
      <View
        className="size-8 items-center justify-center rounded-full"
        style={{ backgroundColor: inkBg }}
      >
        <SymbolView name="plus" size={16} weight="semibold" tintColor={inkFg} />
      </View>
      <AppText numberOfLines={1} className="flex-1 text-[15px]" style={{ color: mutedText }}>
        {prompt}
      </AppText>
    </GlimmerPressable>
  );

  if (Platform.OS === "android") {
    return (
      <View className="mx-4">
        <View
          style={{
            borderRadius: 18,
            borderCurve: "continuous",
            backgroundColor: cardBg,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: cardBorder,
            elevation: 2,
          }}
        >
          {buttonBody}
        </View>
      </View>
    );
  }

  return (
    <View className="mx-4">
      <GlassSurface
        style={{
          borderRadius: 18,
          borderCurve: "continuous",
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: cardBorder,
        }}
      >
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 0,
            left: 16,
            right: 16,
            height: 0.5,
            backgroundColor: topHighlight,
          }}
        />
        {buttonBody}
      </GlassSurface>
    </View>
  );
}
