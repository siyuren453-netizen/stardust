import { T, useGT } from "gt-react-native";
import { View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { withUniwind } from "uniwind";

import { AppText as Text } from "./ui/AppText";

const ThemedPath = withUniwind(Path);

export function BrandMark(props: { readonly compact?: boolean; readonly stageLabel?: string }) {
  const gt = useGT();
  const compact = props.compact ?? false;
  const iconSize = compact ? 32 : 44;
  const glyphSize = compact ? 19 : 25;

  return (
    <View className="flex-row items-center gap-3">
      <View
        className="items-center justify-center border border-border-subtle bg-subtle"
        style={{
          width: iconSize,
          height: iconSize,
          borderRadius: compact ? 10 : 14,
        }}
      >
        <Svg width={glyphSize} height={glyphSize} viewBox="0 0 24 24" accessibilityElementsHidden>
          <ThemedPath
            d="M10.5 3.5L12.1 8.4L17 10L12.1 11.6L10.5 16.5L8.9 11.6L4 10L8.9 8.4L10.5 3.5ZM18 13.5L18.9 16.1L21.5 17L18.9 17.9L18 20.5L17.1 17.9L14.5 17L17.1 16.1L18 13.5Z"
            colorClassName="accent-primary"
            fill="currentColor"
          />
        </Svg>
      </View>
      <View className="gap-0.5">
        <Text className="font-t3-bold text-lg tracking-[-0.3px] text-foreground">
          {gt("Glimmer", { $context: "app brand name" })}
        </Text>
        {!compact ? (
          <Text className="text-xs font-medium text-foreground-muted">
            <T>Control your agents and workspace anywhere</T>
          </Text>
        ) : null}
      </View>
    </View>
  );
}
