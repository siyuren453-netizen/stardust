import { Pressable, StyleSheet, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import type { GlimmerDepthTokens } from "../../lib/glimmerDepthSurface";

export function UsageStatusCard(props: {
  readonly tokens: GlimmerDepthTokens;
  readonly messages: readonly string[];
  readonly busy?: boolean;
  readonly action?: { readonly label: string; readonly onPress: () => void } | undefined;
}) {
  const { tokens, action } = props;
  return (
    <View
      accessibilityLiveRegion="polite"
      accessibilityState={{ busy: Boolean(props.busy) }}
      style={{
        borderRadius: 16,
        borderCurve: "continuous",
        backgroundColor: tokens.surfaceCard,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: tokens.hairline,
        paddingHorizontal: 16,
        paddingVertical: 14,
        gap: 10,
      }}
    >
      {[...new Set(props.messages)].map((message) => (
        <Text key={message} className="text-sm leading-5" style={{ color: tokens.t2 }}>
          {message}
        </Text>
      ))}
      {props.busy ? (
        <AppActivityIndicator size="small" color={tokens.t2} />
      ) : action ? (
        <Pressable
          accessibilityRole="button"
          onPress={action.onPress}
          style={({ pressed }) => ({
            minHeight: 38,
            paddingHorizontal: 14,
            borderRadius: 999,
            borderCurve: "continuous",
            backgroundColor: tokens.inv,
            alignSelf: "flex-start",
            justifyContent: "center",
            opacity: pressed ? 0.75 : 1,
          })}
          hitSlop={{ top: 4, bottom: 4 }}
        >
          <Text className="text-sm font-t3-semibold" style={{ color: tokens.invInk }}>
            {action.label}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}
