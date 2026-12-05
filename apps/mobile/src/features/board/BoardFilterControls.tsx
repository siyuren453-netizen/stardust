import { useGT } from "gt-react-native";
import { Pressable, ScrollView, Text as RNText, View } from "react-native";
import { AppText } from "../../components/ui/AppText";
import { type BoardProjectOption } from "../../custom/panoramicBoard";
import { type BoardFilterSheetHostOption } from "./BoardFilterSheet";
import {
  BOARD_HORIZONTAL_INSET,
  MIN_TOUCH_TARGET_HEIGHT,
  TABULAR_NUM_TEXT_STYLE,
  shouldShowProjectFilterRow,
  type BoardSurface,
} from "./boardHelpers";
import { triggerLightSelectionHaptic } from "./boardHaptics";

export function TouchSafeFilterChip(props: {
  readonly label: string;
  readonly count?: number | undefined;
  readonly dotColor?: string | undefined;
  readonly selected: boolean;
  readonly surface: BoardSurface;
  readonly onPress: () => void;
}) {
  const { tokens } = props.surface;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.count !== undefined ? `${props.label} ${props.count}` : props.label}
      accessibilityState={{ selected: props.selected }}
      onPress={() => {
        triggerLightSelectionHaptic();
        props.onPress();
      }}
      style={{
        minHeight: MIN_TOUCH_TARGET_HEIGHT,
        justifyContent: "center",
      }}
      className="active:opacity-70"
    >
      <View
        style={[
          {
            height: 32,
            borderRadius: 16,
            paddingHorizontal: 12,
            flexDirection: "row",
            alignItems: "center",
            gap: 5,
          },
          props.selected ? props.surface.selectedChipStyle : props.surface.chipStyle,
        ]}
      >
        {props.dotColor ? (
          <View
            style={{
              width: 6,
              height: 6,
              borderRadius: 3,
              backgroundColor: props.dotColor,
            }}
          />
        ) : null}
        <AppText
          numberOfLines={1}
          style={{
            maxWidth: 148,
            fontSize: 12.5,
            lineHeight: 16,
            fontWeight: props.selected ? "600" : "500",
            color: props.selected ? tokens.lampText : tokens.t2,
            includeFontPadding: false,
          }}
        >
          {props.label}
        </AppText>
        {props.count !== undefined ? (
          <RNText
            style={[
              TABULAR_NUM_TEXT_STYLE,
              {
                fontSize: 12,
                lineHeight: 16,
                fontWeight: props.selected ? "600" : "400",
                color: props.selected ? tokens.lampText : tokens.t3,
              },
            ]}
          >
            {props.count}
          </RNText>
        ) : null}
      </View>
    </Pressable>
  );
}

export function BoardHostAndProjectStrip(props: {
  readonly hostOptions: readonly BoardFilterSheetHostOption[];
  readonly projectOptions: readonly BoardProjectOption[];
  readonly selectedEnvironmentId: string | null;
  readonly selectedProjectKey: string | null;
  readonly surface: BoardSurface;
  readonly onSelectEnvironmentId: (envId: string | null) => void;
  readonly onSelectProjectKey: (projectKey: string | null) => void;
}) {
  const gt = useGT();
  const showRow = shouldShowProjectFilterRow(
    props.projectOptions.length,
    props.selectedProjectKey,
    props.hostOptions.length,
  );
  if (!showRow) return null;
  const { tokens } = props.surface;
  const showHosts = props.hostOptions.length > 1;
  const showProjects = props.projectOptions.length > 1 || props.selectedProjectKey !== null;

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ marginTop: 6 }}
      contentContainerStyle={{
        paddingHorizontal: BOARD_HORIZONTAL_INSET,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
      }}
    >
      {showHosts ? (
        <>
          <TouchSafeFilterChip
            label={gt("All hosts")}
            selected={props.selectedEnvironmentId === null}
            surface={props.surface}
            onPress={() => props.onSelectEnvironmentId(null)}
          />
          {props.hostOptions.map((host) => (
            <TouchSafeFilterChip
              key={host.environmentId}
              label={host.label}
              dotColor={host.online ? tokens.ok : tokens.t4}
              selected={props.selectedEnvironmentId === host.environmentId}
              surface={props.surface}
              onPress={() =>
                props.onSelectEnvironmentId(
                  props.selectedEnvironmentId === host.environmentId ? null : host.environmentId,
                )
              }
            />
          ))}
        </>
      ) : null}

      {showHosts && showProjects ? (
        <View style={{ width: 1, height: 18, backgroundColor: tokens.line, marginHorizontal: 2 }} />
      ) : null}

      {showProjects ? (
        <>
          <TouchSafeFilterChip
            label={gt("All projects")}
            selected={props.selectedProjectKey === null}
            surface={props.surface}
            onPress={() => props.onSelectProjectKey(null)}
          />
          {props.projectOptions.map((option) => (
            <TouchSafeFilterChip
              key={option.projectKey}
              label={option.name}
              count={option.count}
              selected={props.selectedProjectKey === option.projectKey}
              surface={props.surface}
              onPress={() =>
                props.onSelectProjectKey(
                  props.selectedProjectKey === option.projectKey ? null : option.projectKey,
                )
              }
            />
          ))}
        </>
      ) : null}
    </ScrollView>
  );
}
