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
      className="min-h-11 min-w-0 shrink justify-center gap-0.5 active:opacity-60"
    >
      <View className="min-w-0 flex-row items-center gap-1">
        <AppText
          className="shrink font-t3-semibold text-foreground"
          style={{ fontSize: 16, lineHeight: 19 }}
          numberOfLines={1}
        >
          {props.title}
        </AppText>
        <SymbolView name="chevron.down" tintColor={tokens.t3} size={10} />
      </View>
      {subtitle ? (
        <View className="min-w-0 flex-row items-center gap-1.5">
          <View
            className="size-1.5 rounded-full"
            style={{ backgroundColor: props.connected ? tokens.ok : tokens.warn }}
          />
          <AppText
            className="shrink text-foreground-muted"
            style={{ fontSize: 11.5, lineHeight: 14 }}
            numberOfLines={1}
            ellipsizeMode={status ? "head" : "tail"}
          >
            {subtitle}
          </AppText>
        </View>
      ) : null}
    </Pressable>
  );
}
