import IconSunrise from "@tabler/icons-react-native/IconSunrise";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { AppText } from "../../../components/ui/AppText";
import { useGlimmerDepthTokens } from "../../../lib/useGlimmerDepthTokens";

/** The thread list's brand title; tapping it opens the computer connections, as before. */
export function WorkspaceBrandTitle(props: { readonly onOpenEnvironments?: () => void }) {
  const gt = useGT();
  const tokens = useGlimmerDepthTokens();
  const content = (
    <>
      <IconSunrise size={36} color={tokens.accent} strokeWidth={2} />
      <AppText
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.78}
        maxFontSizeMultiplier={1.35}
        className="shrink text-3xl font-t3-bold text-foreground"
      >
        {gt("Glimmer", { $context: "app brand name" })}
      </AppText>
    </>
  );
  return props.onOpenEnvironments ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("Glimmer, Threads")}
      accessibilityHint={gt("Opens computer connections")}
      onPress={props.onOpenEnvironments}
      hitSlop={8}
      className="min-w-0 flex-row items-center gap-1 active:opacity-60"
    >
      {content}
    </Pressable>
  ) : (
    <View
      accessible
      accessibilityRole="header"
      accessibilityLabel={gt("Glimmer, Threads")}
      className="min-w-0 flex-row items-center gap-1"
    >
      {content}
    </View>
  );
}
