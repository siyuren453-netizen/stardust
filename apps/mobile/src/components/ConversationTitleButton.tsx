import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { useGlimmerDepthTokens } from "../lib/useGlimmerDepthTokens";
import { SymbolView } from "./ui/AppSymbol";
import { AppText } from "./ui/AppText";

export function ConversationTitleButton(props: {
  readonly title: string;
  readonly host: string | null;
  readonly connected: boolean;
  readonly status?: string | null | undefined;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const tokens = useGlimmerDepthTokens();
  const status = props.status || (props.connected ? null : gt("Disconnected"));
  const subtitle = [props.host, status].filter(Boolean).join(" · ");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[props.title, subtitle].filter(Boolean).join(", ")}
      accessibilityHint={gt("View quota and context usage")}
      onPress={props.onOpen}
      className="min-h-11 min-w-0 shrink items-center justify-center active:opacity-60"
    >
      <AppText
        className="font-t3-semibold text-center text-[15px] text-foreground"
        style={{ lineHeight: 20, letterSpacing: -0.2 }}
        numberOfLines={1}
        maxFontSizeMultiplier={1.1}
        adjustsFontSizeToFit
        minimumFontScale={0.88}
      >
        {props.title}
      </AppText>
      {subtitle ? (
        <View className="mt-0.5 min-w-0 flex-row items-center gap-1.5">
          {!props.connected ? (
            <View
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={{
                width: 6,
                height: 6,
                borderRadius: 3,
                backgroundColor: tokens.warn,
              }}
            />
          ) : null}
          <AppText
            className="shrink text-xs text-foreground-secondary"
            style={{ lineHeight: 15, color: tokens.t2 }}
            numberOfLines={1}
            maxFontSizeMultiplier={1.1}
            ellipsizeMode={status ? "head" : "tail"}
          >
            {subtitle}
          </AppText>
          <SymbolView name="chevron.down" size={10} tintColor={tokens.t3} />
        </View>
      ) : null}
    </Pressable>
  );
}
