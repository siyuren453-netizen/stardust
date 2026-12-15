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
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: tokens.line,
        borderRadius: 16,
        backgroundColor: tokens.surfaceCard,
        paddingHorizontal: 16,
        paddingVertical: 12,
        gap: 6,
      }}
    >
      {[...new Set(props.messages)].map((message) => (
        <Text key={message} style={{ fontSize: 14, color: tokens.t2 }}>
          {message}
        </Text>
      ))}
      {props.busy ? (
        <AppActivityIndicator size="small" colorClassName="accent-primary" />
      ) : action ? (
        <Pressable
          accessibilityRole="button"
          onPress={action.onPress}
          className="min-h-11 min-w-11 justify-center self-start active:opacity-65"
        >
          <Text style={{ fontSize: 14, fontWeight: "500", color: tokens.accentText }}>
            {action.label}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}
