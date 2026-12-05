import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";
import { AppText } from "../../components/ui/AppText";
import { MIN_TOUCH_TARGET_HEIGHT, type BoardSegment, type BoardSurface } from "./boardHelpers";

export function BoardSegmentedControl(props: {
  readonly options: readonly { readonly value: BoardSegment; readonly label: string }[];
  readonly selected: BoardSegment;
  readonly surface: BoardSurface;
  readonly onSelect: (next: BoardSegment) => void;
}) {
  const gt = useGT();
  const { surface } = props;
  const { tokens } = surface;
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={gt("Board view")}
      style={surface.segmentedTrackStyle}
    >
      {props.options.map((option) => {
        const selected = option.value === props.selected;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityLabel={option.label}
            accessibilityState={{ selected }}
            onPress={() => props.onSelect(option.value)}
            style={[
              {
                flex: 1,
                minHeight: MIN_TOUCH_TARGET_HEIGHT - 6,
                borderRadius: 11,
                alignItems: "center",
                justifyContent: "center",
                paddingHorizontal: 6,
              },
              selected ? surface.segmentedSelectedStyle : undefined,
            ]}
            className="active:opacity-75"
          >
            <AppText
              numberOfLines={1}
              style={{
                fontSize: 13.5,
                lineHeight: 18,
                fontWeight: selected ? "600" : "500",
                color: selected ? tokens.t1 : tokens.t2,
                includeFontPadding: false,
              }}
            >
              {option.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}
