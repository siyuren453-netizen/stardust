import IconSunrise from "@tabler/icons-react-native/IconSunrise";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText } from "../../../components/ui/AppText";
import { useGlimmerDepthTokens } from "../../../lib/useGlimmerDepthTokens";

export function WorkspaceBrandTitle() {
  const gt = useGT();
  const tokens = useGlimmerDepthTokens();
  return (
    <View
      accessible
      accessibilityRole="header"
      accessibilityLabel={gt("Glimmer, Threads")}
      className="min-w-0 flex-row items-center gap-1"
    >
      <IconSunrise size={36} color={tokens.accent} strokeWidth={2} />
      <AppText
        numberOfLines={1}
        adjustsFontSizeToFit
        maxFontSizeMultiplier={1}
        className="shrink text-3xl font-t3-bold text-foreground"
      >
        {gt("Glimmer", { $context: "app brand name" })}
      </AppText>
    </View>
  );
}
