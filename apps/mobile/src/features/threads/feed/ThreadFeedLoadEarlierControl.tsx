import { useGT } from "gt-react-native";
import { type ColorValue, View } from "react-native";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import type { ThreadFeedHistoryControls } from "./types";

export function ThreadFeedLoadEarlierControl(
  props: Omit<ThreadFeedHistoryControls, "onLoadThrough"> & { readonly mutedColor: ColorValue },
) {
  const gt = useGT();
  if (!props.hasMoreHistory && props.error === null) {
    return null;
  }
  return (
    <View className="mb-3 items-center gap-1.5 px-2">
      {props.hasMoreHistory ? (
        <View className="self-center">
          <Button
            label={props.loading ? gt("Loading earlier activity…") : gt("Load earlier activity")}
            tone="secondary"
            accessibilityLabel={gt("Load earlier activity")}
            disabled={props.loading}
            onPress={props.onLoadEarlier}
            icon="chevron.up"
            loading={props.loading}
          />
        </View>
      ) : null}
      {props.error !== null ? (
        <Text className="text-center text-xs" style={{ color: props.mutedColor }}>
          {props.error}
        </Text>
      ) : null}
    </View>
  );
}
